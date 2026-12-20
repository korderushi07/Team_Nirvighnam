"""Small control API the dashboard talks to."""
import hmac

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import settings as S
import guardrails
import olostep
from project_control import ProjectConflict


class ModeBody(BaseModel):
    mode: str


class StepModeBody(BaseModel):
    on: bool


class DecisionBody(BaseModel):
    decision: str  # approve | deny


class ProjectCreateBody(BaseModel):
    project_name: str
    github_repository: str
    project_type: str = "generic_http"
    deployment_type: str = "docker-compose"
    health_endpoints: dict[str, str] | None = None
    health_checks: dict[str, dict] | None = None


class ProjectPermissionsBody(BaseModel):
    service_whitelist: list[str]
    healing_permissions: dict[str, bool]
    mode: str = "shadow"
    confirm_autonomous: bool = False


class OlostepAnswerBody(BaseModel):
    question: str


class EmailResendBody(BaseModel):
    confirmed: bool


class GuardrailsBody(BaseModel):
    disabled: list[str] = []
    max_actions: int | None = None
    max_restarts: int | None = None


def create_app(healer, project_control=None, email_delivery=None):
    app = FastAPI(title="Self-healing agent control API")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173"],
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["*"],
    )

    @app.get("/state")
    def state():
        return healer.state()

    @app.get("/events")
    def events(after: int = 0):
        return healer.events.since(after)

    @app.post("/mode")
    def mode(body: ModeBody):
        if not healer.set_mode(body.mode):
            raise HTTPException(400, "mode must be shadow, approval or autonomous")
        return {"mode": healer.mode}

    @app.get("/guardrails")
    def guardrails_get():
        return guardrails.snapshot()

    @app.put("/guardrails")
    def guardrails_put(body: GuardrailsBody,
                       x_admin_token: str | None = Header(default=None, alias="X-Admin-Token")):
        require_admin(x_admin_token)
        before = guardrails.snapshot()
        try:
            after = guardrails.update(body.model_dump())
        except ValueError as e:
            raise HTTPException(400, str(e))
        changes = [f"{k}: {before[k]} -> {after[k]}" for k in ("disabled", "max_actions", "max_restarts")
                   if before[k] != after[k]]
        if changes:
            healer.events.emit("system", "Guardrails changed by operator (" + "; ".join(changes) + ")")
        return after

    @app.post("/approvals/{aid}")
    def approval(aid: str, body: DecisionBody):
        if not healer.decide_approval(aid, body.decision == "approve"):
            raise HTTPException(404, "no pending approval with that id")
        return {"ok": True}

    @app.post("/stepmode")
    def stepmode(body: StepModeBody):
        healer.step_through = body.on
        if not body.on:
            healer.continue_step()
        return {"step_through": healer.step_through}

    @app.post("/stepmode/continue")
    def step_continue():
        return {"continued": healer.continue_step()}

    @app.post("/incidents/{iid}/replays/{job_id}")
    def replay(iid: str, job_id: str, body: DecisionBody):
        res = healer.decide_replay(iid, job_id, body.decision == "approve")
        if res is None:
            raise HTTPException(404, "no open replay proposal with that job id")
        return res

    @app.get("/incidents")
    def incidents():
        return [healer._inc_summary(i) for i in healer.incidents]

    @app.get("/incidents/{iid}")
    def incident(iid: str):
        for i in healer.incidents:
            if i["id"] == iid:
                return healer.incident_detail(i)
        raise HTTPException(404, "no such incident")

    @app.post("/investigate")
    def investigate():
        iid = healer.start_incident("manual: operator asked for an investigation")
        return {"incident": iid}

    @app.post("/reset")
    def reset():
        healer.reset()
        return {"ok": True}

    def projects_service():
        if project_control is None:
            raise HTTPException(503, "project registry is unavailable")
        return project_control

    def is_admin(token):
        return bool(S.ADMIN_TOKEN and token and hmac.compare_digest(token, S.ADMIN_TOKEN))

    def project_auth(project_id, request):
        """The dashboard server authenticates with the admin token (never exposed to the browser);
        direct API callers can still use the project-scoped token."""
        service = projects_service()
        if not service.registry.get(project_id):
            raise HTTPException(404, "project not found")
        if is_admin(request.headers.get("x-admin-token")):
            return service
        if not service.registry.authorize(project_id, request.headers.get("x-project-token")):
            raise HTTPException(401, "a valid project-scoped token is required")
        return service

    def project_error(error):
        if isinstance(error, KeyError):
            raise HTTPException(404, str(error).strip("'"))
        if isinstance(error, ValueError):
            raise HTTPException(400, str(error))
        raise HTTPException(502, f"{type(error).__name__}: {str(error)[:200]}")

    def require_admin(token):
        """Listing and creating projects need the admin token when NIRVIGHNAM_ADMIN_TOKEN is set.
        The dashboard proxy adds it server-side, so the browser never sees it."""
        if S.ADMIN_TOKEN and not (token and hmac.compare_digest(token, S.ADMIN_TOKEN)):
            raise HTTPException(401, "admin token required")

    def require_email_delivery():
        if email_delivery is None:
            raise HTTPException(503, "operator email delivery is unavailable")
        return email_delivery

    @app.get("/incidents/{iid}/email-history")
    def legacy_email_history(iid: str, request: Request):
        require_admin(request.headers.get("x-admin-token"))
        delivery_service = require_email_delivery()
        history = delivery_service.history(iid, project_id="ticketnest")
        if not history and not any(
            item["id"] == iid for item in getattr(healer, "incidents", [])
        ):
            raise HTTPException(404, "incident not found")
        return history

    @app.get("/incidents/{iid}/email-history/{email_id}")
    def legacy_email_detail(iid: str, email_id: str, request: Request):
        require_admin(request.headers.get("x-admin-token"))
        delivery = require_email_delivery().details(
            iid, email_id, project_id="ticketnest"
        )
        if not delivery:
            raise HTTPException(404, "email delivery not found")
        return delivery

    @app.post("/incidents/{iid}/email-history/{email_id}/resend", status_code=202)
    def legacy_email_resend(
        iid: str, email_id: str, body: EmailResendBody, request: Request
    ):
        require_admin(request.headers.get("x-admin-token"))
        if not body.confirmed:
            raise HTTPException(400, "explicit resend confirmation is required")
        try:
            return require_email_delivery().resend("ticketnest", iid, email_id)
        except KeyError as error:
            raise HTTPException(404, str(error).strip("'")) from error
        except ValueError as error:
            raise HTTPException(409, str(error)) from error

    @app.post("/olostep/answer")
    def olostep_answer(
        body: OlostepAnswerBody,
        x_admin_token: str | None = Header(default=None, alias="X-Admin-Token"),
    ):
        require_admin(x_admin_token)
        question = body.question.strip()
        if not question or len(question) > 500:
            raise HTTPException(400, "question must contain 1 to 500 characters")
        if not S.OLOSTEP_API_KEY:
            raise HTTPException(503, "Olostep is not configured")
        healer.events.emit("tool", f"olostep_answer({question[:80]})", {"question": question}, None)
        result = olostep.answer(question)
        if not result["ok"]:
            healer.events.emit("result", "Olostep lookup failed", result, None)
            raise HTTPException(502, result["error"])
        healer.events.emit("result", "Public documentation search via Olostep", result, None)
        return result

    @app.get("/projects")
    def projects_list(x_admin_token: str | None = Header(default=None, alias="X-Admin-Token")):
        require_admin(x_admin_token)
        service = projects_service()
        # redacted: health payloads, containers and logs need the project-scoped token
        return [service._public_summary(project) for project in service.registry.list()]

    @app.post("/projects")
    def projects_create(body: ProjectCreateBody,
                        x_admin_token: str | None = Header(default=None, alias="X-Admin-Token")):
        require_admin(x_admin_token)
        service = projects_service()
        try:
            if body.deployment_type != "docker-compose":
                raise ValueError("Only Docker Compose deployment is currently supported")
            project, token = service.create_project(body.model_dump())
            return {"project": service._safe_project(project), "project_token": token}
        except Exception as error:
            project_error(error)

    @app.get("/projects/{project_id}")
    def projects_get(project_id: str, request: Request):
        service = project_auth(project_id, request)
        return service._safe_project(service.registry.get(project_id))

    @app.post("/projects/{project_id}/github/verify")
    def projects_github_verify(project_id: str, request: Request):
        service = project_auth(project_id, request)
        try:
            return service.verify_github(project_id)
        except Exception as error:
            project_error(error)

    @app.post("/projects/{project_id}/connector/test")
    def projects_connector_test(project_id: str, request: Request):
        service = project_auth(project_id, request)
        try:
            return service.test_connector(project_id)
        except Exception as error:
            project_error(error)

    @app.post("/projects/{project_id}/discover")
    def projects_discover(project_id: str, request: Request):
        service = project_auth(project_id, request)
        try:
            return {"services": service.discover(project_id)}
        except Exception as error:
            project_error(error)

    @app.post("/projects/{project_id}/check")
    def projects_check(project_id: str, request: Request):
        service = project_auth(project_id, request)
        try:
            return service.check_now(project_id)
        except Exception as error:
            project_error(error)

    @app.put("/projects/{project_id}/permissions")
    def projects_permissions(project_id: str, body: ProjectPermissionsBody,
                             request: Request):
        service = project_auth(project_id, request)
        try:
            return service._safe_project(service.set_permissions(project_id, body.model_dump()))
        except Exception as error:
            project_error(error)

    @app.get("/projects/{project_id}/state")
    def projects_state(project_id: str, request: Request):
        service = project_auth(project_id, request)
        return service.project_state(project_id)

    @app.get("/projects/{project_id}/events")
    def projects_events(project_id: str, request: Request, after: int = 0):
        service = project_auth(project_id, request)
        return service.registry.events(project_id, after=max(0, after))

    @app.get("/projects/{project_id}/incidents")
    def projects_incidents(project_id: str, request: Request):
        service = project_auth(project_id, request)
        return service.registry.incidents(project_id)

    @app.get("/projects/{project_id}/incidents/{incident_id}")
    def projects_incident(project_id: str, incident_id: str,
                          request: Request):
        service = project_auth(project_id, request)
        incident = service.registry.incident(project_id, incident_id)
        if not incident:
            raise HTTPException(404, "incident not found")
        return incident

    @app.get("/projects/{project_id}/incidents/{incident_id}/email-history")
    def projects_email_history(project_id: str, incident_id: str, request: Request):
        service = project_auth(project_id, request)
        if not service.registry.incident(project_id, incident_id):
            raise HTTPException(404, "incident not found")
        return require_email_delivery().history(incident_id, project_id=project_id)

    @app.get("/projects/{project_id}/incidents/{incident_id}/email-history/{email_id}")
    def projects_email_detail(
        project_id: str, incident_id: str, email_id: str, request: Request
    ):
        service = project_auth(project_id, request)
        if not service.registry.incident(project_id, incident_id):
            raise HTTPException(404, "incident not found")
        delivery = require_email_delivery().details(
            incident_id, email_id, project_id=project_id
        )
        if not delivery:
            raise HTTPException(404, "email delivery not found")
        return delivery

    @app.post(
        "/projects/{project_id}/incidents/{incident_id}/email-history/{email_id}/resend",
        status_code=202,
    )
    def projects_email_resend(
        project_id: str,
        incident_id: str,
        email_id: str,
        body: EmailResendBody,
        request: Request,
    ):
        service = project_auth(project_id, request)
        if not service.registry.incident(project_id, incident_id):
            raise HTTPException(404, "incident not found")
        if not body.confirmed:
            raise HTTPException(400, "explicit resend confirmation is required")
        try:
            return require_email_delivery().resend(project_id, incident_id, email_id)
        except KeyError as error:
            raise HTTPException(404, str(error).strip("'")) from error
        except ValueError as error:
            raise HTTPException(409, str(error)) from error

    @app.post("/projects/{project_id}/investigate")
    def projects_investigate(project_id: str, request: Request):
        service = project_auth(project_id, request)
        try:
            incident = service.investigate(project_id)
            return {"incident": incident["id"]}
        except Exception as error:
            project_error(error)

    @app.post("/projects/{project_id}/approvals/{approval_id}")
    def projects_approval(project_id: str, approval_id: str, body: DecisionBody,
                          request: Request):
        service = project_auth(project_id, request)
        if not service.decide_approval(project_id, approval_id, body.decision):
            raise HTTPException(404, "no pending approval with that id")
        return {"ok": True}

    @app.delete("/projects/{project_id}")
    def projects_delete(project_id: str, request: Request):
        service = project_auth(project_id, request)
        try:
            return service.delete_project(project_id)
        except ProjectConflict as error:
            raise HTTPException(409, str(error)) from error
        except Exception as error:
            project_error(error)

    @app.post("/projects/{project_id}/breaker/reset")
    def projects_breaker_reset(project_id: str, request: Request):
        service = project_auth(project_id, request)
        try:
            return service._safe_project(service.reset_breaker(project_id))
        except Exception as error:
            project_error(error)

    @app.get("/projects/{project_id}/logs/{service_name}")
    def projects_logs(project_id: str, service_name: str,
                      request: Request):
        service = project_auth(project_id, request)
        try:
            return service.logs(project_id, service_name)
        except Exception as error:
            project_error(error)

    return app

"""Small control API the dashboard talks to."""
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel


class ModeBody(BaseModel):
    mode: str


class StepModeBody(BaseModel):
    on: bool


class DecisionBody(BaseModel):
    decision: str  # approve | deny


def create_app(healer):
    app = FastAPI(title="Self-healing agent control API")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173"],
        allow_methods=["GET", "POST"],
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

    return app

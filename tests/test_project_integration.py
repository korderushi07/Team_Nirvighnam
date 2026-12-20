"""Offline tests for persistent project ownership and scoped Docker policy."""
import os
import sys
import tempfile
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("CONFIG_DIR", tempfile.mkdtemp())
os.environ.setdefault("STATE_DIR", tempfile.mkdtemp())
sys.path.insert(0, os.path.join(ROOT, "agent"))

for module_name, error_name in (("psycopg2", "Error"), ("redis", "RedisError"), ("requests", "RequestException")):
    try:
        __import__(module_name)
    except ImportError:
        module = types.ModuleType(module_name)
        setattr(module, error_name, type(error_name, (Exception,), {}))
        sys.modules[module_name] = module

import policy  # noqa: E402
from project_connector import LocalDockerConnector  # noqa: E402
from project_control import ProjectControl  # noqa: E402
from project_registry import ProjectRegistry  # noqa: E402
from api import create_app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


class FakeContainer:
    def __init__(self, project_id, service, name):
        self.id = name * 12
        self.name = name
        self.status = "running"
        self.labels = {
            "com.nirvighnam.project_id": project_id,
            "com.nirvighnam.service_name": service,
        }
        self.attrs = {
            "State": {"Status": "running", "Health": {"Status": "healthy"}, "ExitCode": 0},
            "RestartCount": 0,
        }
        self.restart_count = 0

    def reload(self):
        return None

    def restart(self, timeout=5):
        self.restart_count += 1

    def logs(self, **kwargs):
        return b"actual test log\n"


class FakeDockerClient:
    def __init__(self, containers):
        self.items = containers

    def ping(self):
        return True

    def version(self):
        return {"Version": "test-engine"}

    class ContainerCollection:
        def __init__(self, items):
            self.items = items

        def list(self, all=False, filters=None):
            label = (filters or {}).get("label", "")
            return [item for item in self.items
                    if label == f"com.nirvighnam.project_id={item.labels['com.nirvighnam.project_id']}"]

    @property
    def containers(self):
        return self.ContainerCollection(self.items)


class FakeProjectConnector:
    def test_connection(self):
        return {"connected": True, "engine_version": "test-engine"}

    def discover(self, project_id):
        if project_id == "complaintmanagementsystem":
            return [{"service": "backend", "state": "running", "health": "healthy", "restarts": 0}]
        return []

    def inspect(self, project, service):
        return {"service": service, "state": "running", "health": "healthy", "restarts": 0}

    def logs(self, project, service, tail=80):
        return "actual test log\n"

    def restart(self, project, service):
        return {"ok": True, "service": service}


class ProjectIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.temp.name, "projects.db")
        self.registry = ProjectRegistry(self.db_path)

    def tearDown(self):
        self.temp.cleanup()

    def create_data(self, project_name="ComplaintManagementSystem"):
        return {
            "project_name": project_name,
            "github_repository": "https://github.com/NehalM04/ComplaintManagementSystem",
            "project_type": "node_express_sqlite",
            "deployment_type": "docker-compose",
            "health_endpoints": {"backend": "http://host.docker.internal:3000/health"},
        }

    def test_project_and_scoped_token_survive_registry_reopen(self):
        project, token = self.registry.create(self.create_data())
        reopened = ProjectRegistry(self.db_path)
        self.assertEqual(reopened.get(project["project_id"])["project_type"], "node_express_sqlite")
        self.assertTrue(reopened.authorize(project["project_id"], token))
        self.assertFalse(reopened.authorize(project["project_id"], "wrong-token"))
        self.assertNotIn("token", reopened.get(project["project_id"]))

    def test_rotated_token_replaces_the_old_one(self):
        project, old = self.registry.create(self.create_data())
        new = self.registry.rotate_token(project["project_id"])
        self.assertTrue(self.registry.authorize(project["project_id"], new))
        self.assertFalse(self.registry.authorize(project["project_id"], old))
        self.assertIsNone(self.registry.rotate_token("no-such-project"))

    def test_policy_scope_allows_only_explicit_project_service(self):
        incident = {
            "mutations": [],
            "current_attempt": {"diagnosis": {"root_cause": "stopped", "evidence": ["container exited"]}},
        }
        allowed = policy.decide(
            "restart_service", {"service": "backend", "why": "container stopped"},
            "autonomous", incident, None, allowed_services=["backend"], validate_services=["backend"],
        )
        refused = policy.decide(
            "restart_service", {"service": "backend", "why": "restart permission disabled"},
            "autonomous", incident, None, allowed_services=[], validate_services=["backend"],
        )
        self.assertEqual(allowed["decision"], "allow")
        self.assertEqual((refused["decision"], refused["rule"]), ("block", "R1"))

    def test_connector_filters_by_project_label_and_restart_allowlist(self):
        target = FakeContainer("complaintmanagementsystem", "backend", "cms")
        neighbor = FakeContainer("ticketnest", "worker", "tnw")
        connector = LocalDockerConnector(FakeDockerClient([target, neighbor]))
        project, _ = self.registry.create(self.create_data())
        project["discovered_services"] = [{"service": "backend"}]
        self.assertEqual([x["service"] for x in connector.discover(project["project_id"])], ["backend"])
        project["service_whitelist"] = []
        project["healing_permissions"] = {"restart_service": True}
        with self.assertRaises(PermissionError):
            connector.restart(project, "backend")
        project["service_whitelist"] = ["backend"]
        result = connector.restart(project, "backend")
        self.assertTrue(result["ok"])
        self.assertEqual(target.restart_count, 1)
        self.assertEqual(neighbor.restart_count, 0)

    def test_project_api_requires_the_project_scoped_token(self):
        control = ProjectControl(self.registry, FakeProjectConnector(), llm=None)
        client = TestClient(create_app(object(), control))
        created = client.post("/projects", json=self.create_data())
        self.assertEqual(created.status_code, 200, created.text)
        result = created.json()
        project_id = result["project"]["project_id"]
        token = result["project_token"]
        self.assertNotIn("project_token", result["project"])
        self.assertEqual(client.get(f"/projects/{project_id}/state").status_code, 401)
        authenticated = client.get(
            f"/projects/{project_id}/state",
            headers={"X-Project-Token": token},
        )
        self.assertEqual(authenticated.status_code, 200, authenticated.text)

    def test_project_can_be_deleted_with_its_token_but_ticketnest_cannot(self):
        from project_control import ProjectConflict
        control = ProjectControl(self.registry, FakeProjectConnector(), llm=None)
        client = TestClient(create_app(object(), control))
        created = client.post("/projects", json=self.create_data()).json()
        project_id = created["project"]["project_id"]
        headers = {"X-Project-Token": created["project_token"]}
        self.registry.add_event(project_id, "health", "check", {"ok": True})

        self.assertEqual(client.delete(f"/projects/{project_id}").status_code, 401)
        deleted = client.delete(f"/projects/{project_id}", headers=headers)
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertIsNone(self.registry.get(project_id))
        self.assertEqual(self.registry.events(project_id), [])
        self.assertEqual(client.get(f"/projects/{project_id}", headers=headers).status_code, 404)
        with self.assertRaises(ProjectConflict):
            control.delete_project("ticketnest")
        self.assertIsNotNone(self.registry.get("ticketnest"))


import time  # noqa: E402
from unittest import mock  # noqa: E402

import project_control  # noqa: E402
import project_guards  # noqa: E402
import settings as S  # noqa: E402


class FakeResponse:
    def __init__(self, status, body):
        self.status_code = status
        self.raw = types.SimpleNamespace(read=lambda n, decode_content=True: body.encode()[:n])

    def close(self):
        pass


class GenericProjectGuardTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.registry = ProjectRegistry(os.path.join(self.temp.name, "projects.db"))
        self.control = ProjectControl(self.registry, FakeProjectConnector(), llm=None)

    def tearDown(self):
        self.temp.cleanup()

    def generic(self, **overrides):
        data = {
            "project_name": "Orders API",
            "github_repository": "https://github.com/example/orders-api",
            "project_type": "generic_http",
            "health_endpoints": {"api": "http://host.docker.internal:8080/healthz"},
            "health_checks": {"api": {"expect_status": 200, "expect_json": {"db.ok": True}}},
        }
        data.update(overrides)
        return data

    # ---- URL guard (SSRF)
    def test_url_guard_blocks_platform_and_dangerous_targets(self):
        blocked = [
            "http://db:5432/", "http://tn-redis:6379/", "http://agent:8100/projects", "http://chaos:8200/break",
            "http://localhost:3000/health", "http://127.0.0.1:3000/health", "http://169.254.169.254/latest/meta-data",
            "http://metadata.google.internal/", "http://host.docker.internal:2375/containers/json",
            "file:///etc/passwd", "http://user:pw@host.docker.internal:3000/health", "http://[::1]:3000/",
        ]
        for url in blocked:
            self.assertIsNotNone(project_guards.probe_url_problem(url, resolve=False), url)
        for url in ("http://host.docker.internal:3000/health", "https://api.example.com/healthz",
                    "http://orders-api:8080/status"):
            self.assertIsNone(project_guards.probe_url_problem(url, resolve=False), url)

    def test_url_guard_blocks_hosts_that_resolve_to_bad_addresses(self):
        with mock.patch.object(project_guards, "_resolve", return_value={project_guards.ipaddress.ip_address("127.0.0.1")}):
            self.assertIn("blocked address", project_guards.probe_url_problem("http://sneaky.example/health"))

    # ---- generic registration
    def test_any_app_type_and_health_shape_can_register(self):
        with mock.patch.object(project_control, "probe_url_problem", return_value=None):
            project, _ = self.control.create_project(self.generic())
        self.assertEqual(project["project_type"], "generic_http")
        self.assertEqual(project["health_checks"]["api"]["expect_json"], {"db.ok": True})

    def test_registration_rejects_blocked_urls_and_bad_checks(self):
        with self.assertRaises(ValueError):
            self.control.create_project(self.generic(health_endpoints={"api": "http://db:5432/"}, health_checks=None))
        with mock.patch.object(project_control, "probe_url_problem", return_value=None):
            with self.assertRaises(ValueError):
                self.control.create_project(self.generic(health_checks={"api": {"expect_status": 999}}))
            with self.assertRaises(ValueError):
                self.control.create_project(self.generic(health_checks={"other": {}}))
            with self.assertRaises(ValueError):
                self.control.create_project(self.generic(project_type="anything"))

    # ---- generic health evaluation
    def probe(self, status, body, check):
        with mock.patch.object(project_control, "probe_url_problem", return_value=None), \
                mock.patch.object(project_control.requests, "get", return_value=FakeResponse(status, body), create=True):
            return self.control._probe("http://host.docker.internal:8080/healthz", {**project_control.DEFAULT_CHECK, **check})

    def test_plain_200_is_healthy_without_any_app_specific_fields(self):
        self.assertTrue(self.probe(200, "OK", {})["ok"])
        self.assertTrue(self.probe(204, "", {"expect_status": 204})["ok"])
        self.assertFalse(self.probe(500, "OK", {})["ok"])

    def test_project_defined_json_and_text_checks(self):
        body = '{"status": "up", "db": {"ok": true, "engine": "postgres"}}'
        self.assertTrue(self.probe(200, body, {"expect_json": {"db.ok": True, "status": "up"}})["ok"])
        failed = self.probe(200, body, {"expect_json": {"db.engine": "sqlite"}})
        self.assertFalse(failed["ok"])
        self.assertIn("db.engine", failed["problems"][0])
        self.assertFalse(self.probe(200, "degraded", {"expect_text": "healthy"})["ok"])

    def test_legacy_cms_profile_still_requires_its_sqlite_fields(self):
        check = self.control._check_for({"project_type": "node_express_sqlite"}, "backend")
        self.assertEqual(check["expect_json"]["database.engine"], "sqlite")
        self.assertEqual(self.control._check_for({"project_type": "generic_http"}, "x")["expect_json"], {})

    # ---- protected containers
    def test_platform_containers_are_never_discovered_or_restarted(self):
        platform = FakeContainer("orders-api", "db", "tn-db")
        compose_owned = FakeContainer("orders-api", "cache", "cache-1")
        compose_owned.labels["com.docker.compose.project"] = "ticketnest"
        app = FakeContainer("orders-api", "api", "orders-api-1")
        connector = LocalDockerConnector(FakeDockerClient([platform, compose_owned, app]))
        self.assertEqual([x["service"] for x in connector.discover("orders-api")], ["api"])
        project = {"project_id": "orders-api", "service_whitelist": ["db", "api"],
                   "healing_permissions": {"restart_service": True},
                   "discovered_services": [{"service": "db"}, {"service": "api"}]}
        with self.assertRaises((PermissionError, RuntimeError)):
            connector.restart(project, "db")
        self.assertEqual(platform.restart_count, 0)

    def test_restart_refused_when_compose_project_changed_since_discovery(self):
        app = FakeContainer("orders-api", "api", "orders-api-1")
        app.labels["com.docker.compose.project"] = "imposter"
        connector = LocalDockerConnector(FakeDockerClient([app]))
        project = {"project_id": "orders-api", "service_whitelist": ["api"],
                   "healing_permissions": {"restart_service": True},
                   "discovered_services": [{"service": "api", "compose_project": "orders"}]}
        with self.assertRaises(PermissionError):
            connector.restart(project, "api")
        self.assertEqual(app.restart_count, 0)

    # ---- restart circuit breaker
    def test_breaker_trips_after_limit_and_needs_operator_reset(self):
        with mock.patch.object(project_control, "probe_url_problem", return_value=None):
            project, _ = self.control.create_project(self.generic())
        pid = project["project_id"]
        for _ in range(S.RESTART_BREAKER_LIMIT):
            self.assertIsNone(self.control.breaker.problem(pid, "api"))
            self.control.breaker.record(pid, "api")
        self.assertIsNotNone(self.control.breaker.problem(pid, "api"))
        self.assertTrue(self.registry.get(pid)["restart_breaker"]["tripped"])
        self.assertIsNotNone(self.control.breaker.problem(pid, "other-service"))   # whole project is held
        self.control.reset_breaker(pid)
        self.assertIsNone(self.control.breaker.problem(pid, "api"))

    # ---- sustained-failure trigger
    def test_incident_opens_on_sustained_failure_even_if_never_healthy(self):
        with mock.patch.object(project_control, "probe_url_problem", return_value=None):
            project, _ = self.control.create_project(self.generic())
        pid = project["project_id"]
        down = {"healthy": False}
        self.assertFalse(self.control._should_open_incident(pid, {**down, "consecutive_failures": S.PROJECT_FAIL_THRESHOLD - 1}))
        self.assertTrue(self.control._should_open_incident(pid, {**down, "consecutive_failures": S.PROJECT_FAIL_THRESHOLD}))
        now = time.time()
        self.registry.put_incident(pid, {"id": "I-1", "status": "escalated", "started": now - 5, "ended": now})
        self.assertFalse(self.control._should_open_incident(pid, {**down, "consecutive_failures": 9}))   # cooldown
        self.registry.put_incident(pid, {"id": "I-1", "status": "recovered", "started": now - 5, "ended": now})
        self.assertTrue(self.control._should_open_incident(pid, {**down, "consecutive_failures": 9}))    # new outage
        self.registry.update(pid, restart_breaker={"tripped": True, "at": now})
        self.assertFalse(self.control._should_open_incident(pid, {**down, "consecutive_failures": 9}))   # human owns it

    # ---- API exposure
    def test_project_list_is_redacted_and_admin_token_is_enforced_when_set(self):
        with mock.patch.object(project_control, "probe_url_problem", return_value=None):
            project, _ = self.control.create_project(self.generic())
        self.registry.update(project["project_id"], latest_health={"secret": "payload"})
        client = TestClient(create_app(object(), self.control))
        listed = client.get("/projects").json()
        self.assertTrue(all("latest_health" not in item and "health_endpoints" not in item for item in listed))
        with mock.patch.object(S, "ADMIN_TOKEN", "s3cret"):
            self.assertEqual(client.get("/projects").status_code, 401)
            self.assertEqual(client.post("/projects", json=self.generic()).status_code, 401)
            self.assertEqual(client.get("/projects", headers={"X-Admin-Token": "s3cret"}).status_code, 200)
            pid = project["project_id"]
            # the dashboard server's admin token opens any project; nothing else does
            self.assertEqual(client.get(f"/projects/{pid}/state", headers={"X-Admin-Token": "s3cret"}).status_code, 200)
            self.assertEqual(client.get(f"/projects/{pid}/state", headers={"X-Admin-Token": "wrong"}).status_code, 401)
            self.assertEqual(client.get(f"/projects/{pid}/state").status_code, 401)


if __name__ == "__main__":
    unittest.main(verbosity=2)

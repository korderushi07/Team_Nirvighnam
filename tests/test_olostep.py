"""Offline tests for the Olostep client and agent tool wiring."""
import os
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("CONFIG_DIR", tempfile.mkdtemp())
os.environ.setdefault("STATE_DIR", tempfile.mkdtemp())
os.environ.setdefault("LLM_PROVIDER", "mock")
os.environ["OLOSTEP_API_KEY"] = "olostep_QBUO0UPIjLYs7Nu1ZjidlgpBkRtnfbIyP2i6"
sys.path.insert(0, os.path.join(ROOT, "agent"))

for module_name, error_name in (("psycopg2", "Error"), ("redis", "RedisError")):
    try:
        __import__(module_name)
    except ImportError:
        module = types.ModuleType(module_name)
        setattr(module, error_name, type(error_name, (Exception,), {}))
        sys.modules[module_name] = module

import olostep  # noqa: E402
import settings as S  # noqa: E402
import tools as T  # noqa: E402
from project_control import ProjectControl  # noqa: E402
from api import create_app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


class FakeResponse:
    status_code = 200

    def __init__(self, body):
        self.body = body

    def json(self):
        return self.body


class FakeEvents:
    def __init__(self):
        self.items = []

    def emit(self, event_type, title, detail=None, incident=None):
        self.items.append((event_type, title, detail, incident))


class FakeHealer:
    def __init__(self):
        self.events = FakeEvents()


class OlostepTests(unittest.TestCase):
    def setUp(self):
        self.original_key = S.OLOSTEP_API_KEY
        self.original_admin = S.ADMIN_TOKEN
        S.OLOSTEP_API_KEY = "test-key-not-real"

    def tearDown(self):
        S.OLOSTEP_API_KEY = self.original_key
        S.ADMIN_TOKEN = self.original_admin

    def test_answer_uses_server_key_and_returns_sources(self):
        response = FakeResponse({
            "result": {
                "result": "Use the documented retry setting.",
                "sources": ["https://docs.example.com/retries"],
            },
        })
        with patch.object(olostep.requests, "post", return_value=response) as post:
            result = olostep.answer("General retry documentation")

        self.assertTrue(result["ok"])
        self.assertEqual(result["data"], "Use the documented retry setting.")
        self.assertEqual(result["sources"], ["https://docs.example.com/retries"])
        self.assertEqual(post.call_args.kwargs["headers"]["Authorization"], "Bearer test-key-not-real")
        self.assertNotIn("test-key-not-real", str(result))

    def test_scrape_rejects_blocked_urls_before_request(self):
        with patch.object(olostep, "probe_url_problem", return_value="private address"), \
                patch.object(olostep.requests, "post") as post:
            result = olostep.scrape("http://127.0.0.1/private")

        self.assertFalse(result["ok"])
        self.assertIn("private address", result["error"])
        post.assert_not_called()

    def test_tools_are_read_only_and_dispatched(self):
        names = {spec["name"] for spec in T.TOOL_SPECS}
        self.assertIn("olostep_answer", names)
        self.assertIn("olostep_scrape", names)
        self.assertEqual(T.SPEC_BY_NAME["olostep_answer"]["tier"], T.READ)
        project_names = {spec["name"] for spec in ProjectControl._specs(["api"], [])}
        self.assertIn("olostep_answer", project_names)
        self.assertIn("olostep_scrape", project_names)
        toolbox = T.Toolbox(None, None, None)
        with patch.object(olostep, "answer", return_value={"ok": True}) as answer:
            result = toolbox.call("olostep_answer", {"question": "generic docs"})
        self.assertEqual(result, {"ok": True})
        answer.assert_called_once_with("generic docs")

    def test_answer_is_unavailable_without_key(self):
        S.OLOSTEP_API_KEY = ""
        with patch.object(olostep.requests, "post") as post:
            result = olostep.answer("generic docs")

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"], "not configured")
        post.assert_not_called()

    def test_dashboard_demo_returns_and_logs_public_sources(self):
        S.ADMIN_TOKEN = ""
        healer = FakeHealer()
        client = TestClient(create_app(healer))
        result = {
            "ok": True,
            "data": "A general answer",
            "sources": ["https://docs.example.com/page"],
        }
        with patch.object(olostep, "answer", return_value=result) as answer:
            response = client.post(
                "/olostep/answer",
                json={"question": "General public docs"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), result)
        answer.assert_called_once_with("General public docs")
        self.assertEqual([item[0] for item in healer.events.items], ["tool", "result"])
        self.assertEqual(healer.events.items[1][2]["sources"], result["sources"])


if __name__ == "__main__":
    unittest.main()

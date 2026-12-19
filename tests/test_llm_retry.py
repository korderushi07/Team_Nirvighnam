"""Offline tests for the Gemini adapter's retry/error handling (audit findings F7, F16, F26, F32).

No network: the OpenAI client is replaced by a fake that raises real `openai` exception types.
Run from the project root:   python tests/test_llm_retry.py
"""
import os
import sys
import tempfile
import time
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ["GEMINI_API_KEY"] = "test-key-not-real"   # only so chat() does not stop early; never sent anywhere
os.environ.setdefault("LLM_PROVIDER", "gemini")
os.environ.setdefault("CONFIG_DIR", tempfile.mkdtemp())
os.environ.setdefault("STATE_DIR", tempfile.mkdtemp())
sys.path.insert(0, os.path.join(ROOT, "agent"))

import httpx  # noqa: E402
import openai  # noqa: E402
from openai.types.chat import ChatCompletion  # noqa: E402

import llm  # noqa: E402

REQ = httpx.Request("POST", "https://example.invalid/v1/chat/completions")


def status_error(cls, code, body, headers=None):
    resp = httpx.Response(code, request=REQ, headers=headers or {}, text=str(body))
    return cls(f"Error code: {code}", response=resp, body=body)


OK = ChatCompletion.model_validate({
    "id": "x", "object": "chat.completion", "created": 0, "model": "m",
    "choices": [{"index": 0, "finish_reason": "tool_calls", "message": {
        "role": "assistant", "content": None,
        "tool_calls": [{"id": "", "type": "function",
                        "function": {"name": "get_status", "arguments": '{"why": "start"}'}}]}}]})

EMPTY = ChatCompletion.model_validate({"id": "x", "object": "chat.completion", "created": 0, "model": "m", "choices": []})


class FakeCompletions:
    def __init__(self, outcomes):
        self.outcomes, self.calls = list(outcomes), 0

    def create(self, **kw):
        self.calls += 1
        out = self.outcomes.pop(0) if self.outcomes else OK
        if isinstance(out, Exception):
            raise out
        return out


def make(outcomes):
    llm.S.GEMINI_API_KEY = "test-key-not-real"   # settings may already be imported by another test file
    g = llm.GeminiLLM("gemini-test")
    comp = FakeCompletions(outcomes)
    g.client = type("C", (), {"chat": type("Ch", (), {"completions": comp})()})()
    waits, sleeps = [], []
    g.on_wait = waits.append
    # no real waiting, and do not touch the global time module (other test files share the process)
    llm.time = types.SimpleNamespace(sleep=sleeps.append, monotonic=time.monotonic, time=time.time)
    llm._last_call_ts = 0.0
    return g, comp, waits, sleeps


def chat(g):
    return g.chat("sys", [{"role": "user", "content": "hi"}], [{"name": "get_status", "description": "d",
                                                              "parameters": {"type": "object", "properties": {}}}])


class RetryTests(unittest.TestCase):
    def test_429_then_503_then_success(self):
        g, comp, waits, sleeps = make([
            status_error(openai.RateLimitError, 429, [{"error": {"message": "quota"}}]),
            status_error(openai.InternalServerError, 503, {"error": {"message": "overloaded"}}),
        ])
        out = chat(g)
        self.assertEqual(comp.calls, 3)
        self.assertEqual(out["tool_calls"][0]["name"], "get_status")
        self.assertTrue(out["tool_calls"][0]["id"].startswith("call-"))          # empty id -> unique counter id
        self.assertEqual(len(waits), 2)
        self.assertIn("rate-limited (429), waiting 5s (retry 1/4)", waits[0])     # backoff 5 s
        self.assertIn("unavailable (503), waiting 10s (retry 2/4)", waits[1])     # backoff 10 s
        self.assertIn(5, sleeps)
        self.assertIn(10, sleeps)

    def test_retry_after_header_is_used(self):
        g, comp, waits, sleeps = make([status_error(openai.RateLimitError, 429, "slow down", {"retry-after": "7"})])
        chat(g)
        self.assertIn("waiting 7s (retry 1/4)", waits[0])

    def test_timeout_is_retried(self):
        g, comp, waits, _ = make([openai.APITimeoutError(request=REQ)])
        chat(g)
        self.assertEqual(comp.calls, 2)
        self.assertIn("unavailable (timeout)", waits[0])

    def test_404_is_not_retried_and_shows_body(self):
        body = [{"error": {"code": 404, "message": "This model is no longer available to new users."}}]
        g, comp, waits, _ = make([status_error(openai.NotFoundError, 404, body)])
        with self.assertRaises(llm.LLMUnavailable) as cm:
            chat(g)
        self.assertEqual(comp.calls, 1)
        self.assertEqual(waits, [])
        self.assertIn("404", str(cm.exception))
        self.assertIn("no longer available to new users", str(cm.exception))   # server's reason, not just "Error code"

    def test_gives_up_after_4_retries(self):
        g, comp, waits, sleeps = make([status_error(openai.InternalServerError, 503, "busy")] * 5)
        with self.assertRaises(llm.LLMUnavailable) as cm:
            chat(g)
        self.assertEqual(comp.calls, 5)                                  # 1 try + 4 retries
        self.assertEqual([w.split("retry ")[1].rstrip(")") for w in waits], ["1/4", "2/4", "3/4", "4/4"])
        self.assertEqual([s for s in sleeps if s >= 5], [5, 10, 20, 40])
        self.assertIn("still failing after 4 retries", str(cm.exception))

    def test_empty_choices(self):
        g, _, _, _ = make([EMPTY])
        with self.assertRaises(llm.LLMUnavailable) as cm:
            chat(g)
        self.assertEqual(str(cm.exception), "empty response")


if __name__ == "__main__":
    unittest.main(verbosity=2)

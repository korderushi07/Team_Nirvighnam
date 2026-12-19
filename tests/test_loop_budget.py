"""Offline tests for the agent loop's budget handling (audit findings F2, F3, F4, F13).

No network, no Docker, no Postgres/Redis: fake LLM, fake queue, fake canary. The real loop, policy
and verifier code run. Run from the project root:   python tests/test_loop_budget.py
"""
import json
import os
import sys
import tempfile
import time
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.update({"LLM_PROVIDER": "mock", "MAX_STEPS": "6", "MAX_ACTIONS": "3", "VERIFY_WINDOW_S": "0",
                   "STATE_DIR": tempfile.mkdtemp(), "CONFIG_DIR": tempfile.mkdtemp()})
sys.path.insert(0, os.path.join(ROOT, "agent"))

# psycopg2 / redis are only needed for real connections; stub them when not installed.
for _name, _err in (("psycopg2", "Error"), ("redis", "RedisError"), ("requests", "RequestException")):
    try:
        __import__(_name)
    except ImportError:
        _m = types.ModuleType(_name)
        setattr(_m, _err, type(_err, (Exception,), {}))
        sys.modules[_name] = _m

import loop  # noqa: E402
import prompts  # noqa: E402
import tools as T  # noqa: E402
import verify  # noqa: E402
from events import EventLog  # noqa: E402

verify.time.sleep = lambda s: None  # keep the verifier fast


class FakeRedis:
    """Just the list commands the agent uses. Index -1 is the oldest job (queue head), like the real queue."""

    def __init__(self):
        self.lists = {"jobs": [], "jobs:dead": []}

    def _l(self, k):
        return self.lists.setdefault(k, [])

    def llen(self, k):
        return len(self._l(k))

    def lpush(self, k, v):
        self._l(k).insert(0, v)

    def lindex(self, k, i):
        lst = self._l(k)
        return lst[i] if -len(lst) <= i < len(lst) else None

    def lrange(self, k, a, b):
        lst = self._l(k)
        b = len(lst) - 1 if b == -1 else b
        a = len(lst) + a if a < 0 else a
        return lst[a:b + 1]

    def lrem(self, k, n, v):
        lst = self._l(k)
        if v in lst:
            lst.remove(v)
            return 1
        return 0


class FakeToolbox(T.Toolbox):
    fail_quarantine = False

    def _rows(self, sql, params=None):
        if "count(*) AS n FROM orders" in sql:
            return [{"n": 0}]
        return []

    def quarantine_head_job(self, job_id):
        if self.fail_quarantine:
            return {"ok": False, "error": "that job is no longer at the head of the queue"}
        return super().quarantine_head_job(job_id)


class FakeInfra:
    def __init__(self):
        self.restarted = []
        self.on_restart = None

    def status(self):
        return {}

    def restart(self, svc):
        self.restarted.append(svc)
        if self.on_restart:
            self.on_restart()


class FakeCanary:
    def run_once(self):
        return {"ts": time.time(), "ok": True, "step": "done", "error": None, "order_id": 1, "latency_s": 0.1}


class FakeMonitor:
    def recent(self, n=15):
        return []

    def consecutive_failures(self):
        return 0

    def first_failure_ts(self):
        return time.time()

    def last_ok(self):
        return True

    def clear(self):
        pass


class ScriptedLLM:
    """Returns the scripted tool calls in order, then repeats the last one forever."""

    def __init__(self, script):
        self.script, self.i, self.seen_budget_msg = script, 0, False

    def chat(self, system, messages, specs):
        if any(m["role"] == "user" and m["content"] == prompts.BUDGET for m in messages):
            self.seen_budget_msg = True
        name, args = self.script[min(self.i, len(self.script) - 1)]
        self.i += 1
        return {"text": "", "tool_calls": [{"id": f"t{self.i}", "name": name, "args": args}]}


def make_healer(llm, fail_quarantine=False):
    r, infra = FakeRedis(), FakeInfra()
    h = loop.Healer(infra, r, llm, EventLog(None), FakeMonitor(), FakeCanary())
    h.tools = FakeToolbox(infra, r, h.monitor)
    h.tools.fail_quarantine = fail_quarantine
    r.lpush("jobs", json.dumps({"job_id": "bad1", "order_id": 7, "seat": "??", "email": "x@test"}))
    return h


def run_incident(h, timeout=15):
    h.start_incident("test: canary failing")
    inc = h.incidents[-1]
    t_end = time.time() + timeout
    while inc["status"] == "investigating" and time.time() < t_end:
        time.sleep(0.05)
    return inc


DIAG = ("record_diagnosis", {"root_cause": "test", "evidence": ["e"], "confidence": 0.9, "planned_action": "act"})


class LoopBudgetTests(unittest.TestCase):
    def setUp(self):
        loop.S.STUCK_HEAD_S = 0  # these tests are about the budget, not R4's stuck-head evidence (see test_policy.py)

    def test_budget_exhausted_after_successful_fix_runs_verifier(self):
        # quarantine succeeds, then the model never verifies and never reports -> step budget runs out
        llm = ScriptedLLM([("queue_inspect", {}), DIAG, ("quarantine_head_job", {"job_id": "bad1"}), ("get_status", {})])
        h = make_healer(llm)
        inc = run_incident(h)
        self.assertEqual(len(inc["mutations"]), 1)
        self.assertEqual(len(inc["verifications"]), 1, "verifier was not run automatically")
        self.assertNotEqual(inc["status"], "escalated")
        self.assertEqual(inc["status"], "recovered")
        self.assertIn("job bad1 (order #7)", inc["brief"])          # final snapshot lists the dead-letter job
        self.assertNotIn("no fix was applied", inc["brief"])

    def test_failed_quarantine_does_not_consume_action_budget(self):
        # 4 failed quarantines (> MAX_ACTIONS=3), then a restart must still be allowed; final_report without verify
        script = [DIAG] + [("quarantine_head_job", {"job_id": "bad1"})] * 4 + [
            ("restart_service", {"service": "worker"}),
            ("final_report", {"outcome": "recovered", "root_cause": "test", "summary": "test"})]
        h = make_healer(ScriptedLLM(script), fail_quarantine=True)
        h.infra.on_restart = lambda: h.r.lists["jobs"].clear()  # the restarted worker drains the queue
        inc = run_incident(h)
        self.assertEqual([m["tool"] for m in inc["mutations"]], ["restart_service"])
        self.assertEqual(h.infra.restarted, ["worker"])
        blocked_r2 = [e for e in h.events.for_incident(inc["id"]) if e["type"] == "policy" and e["detail"].get("rule") == "R2"]
        self.assertEqual(blocked_r2, [], "failed calls consumed the action budget")
        self.assertEqual(len(inc["verifications"]), 1, "final_report did not trigger the verifier (F3)")
        self.assertEqual(inc["status"], "recovered")

    def test_report_text_when_actions_unverified(self):
        import incident
        inc = {"id": "INC-X", "status": "escalated", "mode": "autonomous", "trigger": "t", "first_failure": 0,
               "ended": 1, "mutations": [{"tool": "restart_service", "args": {}, "decision": "auto"}] * 2,
               "last_verify": None, "report": {}, "final_snapshot": {"dead_letter": [], "pending_count": 0, "pending_ids": []}}
        brief = incident.build_brief(inc, [])
        self.assertIn("Not run (2 actions were applied, outcome unverified)", brief)
        self.assertIn("Dead-letter jobs: 0", brief)


if __name__ == "__main__":
    unittest.main(verbosity=2)

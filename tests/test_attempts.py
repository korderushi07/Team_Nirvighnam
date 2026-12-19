"""Offline tests for the attempt-based healing loop (diagnose -> policy -> act -> verify).

No network, no Docker, no Postgres/Redis: fake LLM, fake toolbox, fake canary. The real loop, policy and verifier run.
Run from the project root:   python tests/test_attempts.py
"""
import json
import os
import sys
import tempfile
import time
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("LLM_PROVIDER", "mock")
os.environ.setdefault("CONFIG_DIR", tempfile.mkdtemp())
os.environ.setdefault("STATE_DIR", tempfile.mkdtemp())
sys.path.insert(0, os.path.join(ROOT, "agent"))

for _name, _err in (("psycopg2", "Error"), ("redis", "RedisError"), ("requests", "RequestException")):
    try:
        __import__(_name)
    except ImportError:
        _m = types.ModuleType(_name)
        setattr(_m, _err, type(_err, (Exception,), {}))
        sys.modules[_name] = _m

import loop  # noqa: E402
import prompts  # noqa: E402
import settings as S  # noqa: E402
import tools as T  # noqa: E402
import verify  # noqa: E402
from events import EventLog  # noqa: E402

verify.time = types.SimpleNamespace(sleep=lambda s: None, time=time.time)  # fast verifier, global time untouched


class FakeRedis:
    def __init__(self):
        self.lists = {"jobs": [], "jobs:dead": []}

    def llen(self, k):
        return len(self.lists.setdefault(k, []))

    def lpush(self, k, v):
        self.lists.setdefault(k, []).insert(0, v)

    def lindex(self, k, i):
        lst = self.lists.setdefault(k, [])
        return lst[i] if -len(lst) <= i < len(lst) else None

    def lrange(self, k, a, b):
        lst = self.lists.setdefault(k, [])
        b = len(lst) - 1 if b == -1 else b
        a = len(lst) + a if a < 0 else a
        return lst[a:b + 1]

    def lrem(self, k, n, v):
        lst = self.lists.setdefault(k, [])
        if v in lst:
            lst.remove(v)
            return 1
        return 0


class World:
    """The fake system. The customer journey works once `fixed` is True."""

    def __init__(self, fix_on=None):
        self.fixed, self.fix_on, self.calls = False, fix_on, []


class FakeInfra:
    def __init__(self, world):
        self.world = world

    def status(self):
        return {"worker": {"state": "running", "restarts": 0}}

    def logs(self, svc, tail=40, since=None):
        return "some log line\n"

    def _act(self, what):
        self.world.calls.append(what)
        if self.world.fix_on == what:
            self.world.fixed = True

    def restart(self, svc):
        self._act(f"restart:{svc}")

    def unpause(self, svc):
        self._act(f"unpause:{svc}")


class FakeToolbox(T.Toolbox):
    def _rows(self, sql, params=None):
        if "HAVING" in sql:            # verifier's duplicate-ticket query: no duplicates
            return []
        return [{"n": 0}] if "count(*) AS n" in sql else []


class FakeCanary:
    def __init__(self, world):
        self.world = world

    def run_once(self):
        ok = self.world.fixed
        return {"ts": time.time(), "ok": ok, "step": "done" if ok else "ticket_wait",
                "error": None if ok else "no ticket", "order_id": 1, "latency_s": 0.1}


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
    """Plays the scripted tool calls in order, then repeats the last one. Records every message list it saw."""

    def __init__(self, script):
        self.script, self.i, self.seen = script, 0, []

    def chat(self, system, messages, specs):
        self.seen.append([dict(m) for m in messages])
        name, args = self.script[min(self.i, len(self.script) - 1)]
        self.i += 1
        return {"text": "", "tool_calls": [{"id": f"t{self.i}", "name": name, "args": {"why": f"step {self.i}", **args}}]}

    def all_user_text(self):
        return " ".join(str(m["content"]) for msgs in self.seen for m in msgs if m["role"] == "user")


def diag(cause="test cause", action="act"):
    return ("record_diagnosis", {"root_cause": cause, "evidence": ["log line"], "confidence": 0.7, "planned_action": action})


def make_healer(llm, world):
    infra, r = FakeInfra(world), FakeRedis()
    h = loop.Healer(infra, r, llm, EventLog(None), FakeMonitor(), FakeCanary(world))
    h.tools = FakeToolbox(infra, r, h.monitor)
    return h


def run(h, timeout=20):
    h.start_incident("1 order(s) pending for more than 15s without a ticket: #7 (oldest 20s)", source="watcher")
    inc = h.incidents[-1]
    t_end = time.time() + timeout
    while inc["status"] == "investigating" and time.time() < t_end:
        time.sleep(0.02)
    return inc


def steps(h, inc, phase=None):
    return [e for e in h.events.for_incident(inc["id"]) if e["type"] == "step" and (phase is None or e["phase"] == phase)]


class AttemptTests(unittest.TestCase):
    def setUp(self):
        S.HEAL_MAX_ATTEMPTS, S.ATTEMPT_MAX_TURNS, S.VERIFY_WINDOW_S, S.MAX_ACTIONS = 3, 8, 0, 3
        S.STATE_DIR = tempfile.mkdtemp()

    def test_a_retry_gets_previous_failure_and_succeeds(self):
        world = World(fix_on="unpause:provider")
        llm = ScriptedLLM([("get_status", {}), diag("worker is wedged", "restart worker"),
                           ("restart_service", {"service": "worker"}),
                           diag("provider is frozen", "unpause provider"), ("unpause_service", {"service": "provider"})])
        h = make_healer(llm, world)
        inc = run(h)
        self.assertEqual(inc["status"], "recovered")
        self.assertEqual([a["verdict"] for a in inc["attempts"]], ["failed", "recovered"])
        retry_text = llm.all_user_text()
        self.assertIn("Attempt 2 of 3", retry_text)
        self.assertIn("restart_service", retry_text)          # actions already tried
        self.assertIn("failed", retry_text)                   # previous verifier verdict
        decisions = [e["detail"]["outcome"] for e in steps(h, inc, "decision")]
        self.assertEqual(decisions, ["retry", "resolved"])
        self.assertEqual(len(inc["verifications"]), 2)        # code verified after each successful change

    def test_b_three_failed_attempts_escalate_with_handoff(self):
        world = World(fix_on=None)
        llm = ScriptedLLM([diag(), ("restart_service", {"service": "worker"}),
                           diag(), ("restart_service", {"service": "shop"}),
                           diag(), ("restart_service", {"service": "provider"})])
        h = make_healer(llm, world)
        inc = run(h)
        self.assertEqual(inc["status"], "escalated")
        self.assertEqual(inc["escalation_reason"], "attempts_exhausted")
        ho = inc["handoff"]
        self.assertEqual(len(ho["attempts"]), 3)
        self.assertEqual([a["verdict"] for a in ho["attempts"]], ["failed", "failed", "failed"])
        self.assertTrue(all(a["action"] for a in ho["attempts"]))
        self.assertEqual(ho["root_cause_hypothesis"], "test cause")
        self.assertTrue(ho["suggested_operator_steps"])
        self.assertIn("Healing attempts", inc["brief"])

    def test_c_mutation_before_diagnosis_is_refused(self):
        world = World(fix_on="restart:worker")
        llm = ScriptedLLM([("restart_service", {"service": "worker"}), diag(), ("restart_service", {"service": "worker"})])
        h = make_healer(llm, world)
        inc = run(h)
        pol = steps(h, inc, "policy")
        self.assertEqual(pol[0]["status"], "blocked")
        r0 = next(r for r in pol[0]["detail"]["rules"] if r["id"] == "R0")
        self.assertFalse(r0["ok"])
        self.assertEqual({r["id"] for r in pol[0]["detail"]["rules"]},
                         {"SCHEMA", "R0", "R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"})   # every rule evaluated
        self.assertEqual(world.calls, ["restart:worker"])      # executed only once, after the diagnosis
        self.assertEqual(inc["status"], "recovered")

    def test_d_only_forbidden_fix_hands_off_after_diagnosis(self):
        world = World()
        llm = ScriptedLLM([("db_query", {"sql": "SHOW default_transaction_read_only"}),
                           ("escalate", {"reason": "too early"}),                     # refused: no diagnosis yet
                           diag("database refuses writes", "privileged DB change"),
                           ("db_admin_change", {"sql": "ALTER DATABASE shop RESET default_transaction_read_only"}),
                           ("escalate", {"reason": "the fix needs a DB admin", "next_steps_for_operator": "reset the setting"})])
        h = make_healer(llm, world)
        inc = run(h)
        self.assertEqual(inc["status"], "escalated")
        self.assertEqual(inc["escalation_reason"], "forbidden_fix")
        self.assertEqual(inc["mutations"], [])
        self.assertEqual(len(inc["attempts"]), 1)               # no further attempts consumed
        self.assertEqual(inc["verifications"], [])              # nothing changed, nothing to verify
        self.assertEqual(inc["handoff"]["attempts"][0]["verdict"], "escalated before acting")
        self.assertIn("reset the setting", inc["handoff"]["suggested_operator_steps"])
        blocked = [e for e in steps(h, inc, "policy") if e["detail"]["tool"] == "db_admin_change"][0]
        self.assertEqual(blocked["status"], "blocked")

    def test_e_turn_cap_still_runs_verifier(self):
        world = World()
        world.fixed = True                                      # the problem went away by itself
        llm = ScriptedLLM([("get_status", {})])                 # never diagnoses, never acts
        h = make_healer(llm, world)
        inc = run(h)
        self.assertEqual(len(inc["verifications"]), 1)
        self.assertEqual(inc["status"], "recovered")
        self.assertIn("turn cap", inc["attempts"][0]["end"])
        self.assertIn(prompts.BUDGET, llm.all_user_text())     # warned 2 turns before the cap
        self.assertEqual(llm.i, S.ATTEMPT_MAX_TURNS)

    def test_step_events_have_required_fields(self):
        world = World(fix_on="restart:worker")
        h = make_healer(ScriptedLLM([("get_status", {}), diag(), ("restart_service", {"service": "worker"})]), world)
        inc = run(h)
        phases = {e["phase"] for e in steps(h, inc)}
        self.assertEqual(phases, {"detect", "diagnose", "policy", "act", "verify", "decision"})
        for e in steps(h, inc):
            for k in ("incident", "attempt", "phase", "status", "title", "detail", "ts"):
                self.assertIn(k, e)
        self.assertEqual(steps(h, inc, "detect")[0]["attempt"], 0)
        dg = [e for e in steps(h, inc, "diagnose") if e["status"] == "ok"][0]["detail"]
        self.assertEqual(dg["tools"][0]["name"], "get_status")
        self.assertEqual(dg["diagnosis"]["root_cause"], "test cause")
        detail = h.incident_detail(inc)
        self.assertEqual(detail["attempts"][0]["n"], 1)
        self.assertTrue(detail["attempts"][0]["phases"])
        json.dumps(detail, default=str)                         # serialisable for GET /incidents/{id}


if __name__ == "__main__":
    unittest.main(verbosity=2)

"""Offline probes for the policy gate and tool hardening (audit findings F5, F6, F10, F11, F12, F24).

No network, no Docker, no Postgres/Redis (stubbed when not installed). Run from the project root:
    python tests/test_policy.py
"""
import json
import os
import sys
import tempfile
import time
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("CONFIG_DIR", tempfile.mkdtemp())
os.environ.setdefault("STATE_DIR", tempfile.mkdtemp())
os.environ.setdefault("LLM_PROVIDER", "mock")
sys.path.insert(0, os.path.join(ROOT, "agent"))

for _name, _err in (("psycopg2", "Error"), ("redis", "RedisError"), ("requests", "RequestException")):
    try:
        __import__(_name)
    except ImportError:
        _m = types.ModuleType(_name)
        setattr(_m, _err, type(_err, (Exception,), {}))
        sys.modules[_name] = _m

import deploys  # noqa: E402
import policy  # noqa: E402
import settings as S  # noqa: E402
import tools as T  # noqa: E402


class FakeRedis:
    """List commands only. Index -1 is the oldest job (queue head), like the real queue."""

    def __init__(self):
        self.lists = {"jobs": [], "jobs:dead": []}

    def llen(self, k):
        return len(self.lists[k])

    def lpush(self, k, v):
        self.lists[k].insert(0, v)

    def lindex(self, k, i):
        lst = self.lists[k]
        return lst[i] if -len(lst) <= i < len(lst) else None

    def lrange(self, k, a, b):
        lst = self.lists[k]
        b = len(lst) - 1 if b == -1 else b
        a = len(lst) + a if a < 0 else a
        return lst[a:b + 1]

    def lrem(self, k, n, v):
        if v in self.lists[k]:
            self.lists[k].remove(v)
            return 1
        return 0


class FakeInfra:
    def __init__(self):
        self.worker_restarts = 0
        self.log_since, self.log_all = "", ""

    def status(self):
        return {"worker": {"state": "running", "restarts": self.worker_restarts}}

    def logs(self, svc, tail=40, since=None):
        return self.log_since if since else self.log_all


class FakeToolbox(T.Toolbox):
    tickets_for = set()

    def _rows(self, sql, params=None):
        if "FROM tickets" in sql:
            oid = params[0] if params else int(sql.rsplit("=", 1)[1])
            return [{"n": 1 if oid in self.tickets_for else 0}]
        return []


def job(jid, oid):
    return json.dumps({"job_id": jid, "order_id": oid, "seat": "A1", "email": "x@test"})


def new_inc(**kw):
    diag = {"root_cause": "test", "evidence": ["e"], "confidence": 0.9, "planned_action": "x"}
    inc = {"mutations": [], "live_versions_at_start": {}, "current_attempt": {"diagnosis": diag}}
    inc.update(kw)
    return inc


class PolicyTests(unittest.TestCase):
    def setUp(self):
        S.STUCK_HEAD_S = 10
        S.CONFIG_DIR = tempfile.mkdtemp()  # always a private dir, whatever order the test files were imported in
        self.r, self.infra = FakeRedis(), FakeInfra()
        self.tb = FakeToolbox(self.infra, self.r, None)
        FakeToolbox.tickets_for = set()
        self.r.lpush("jobs", job("head1", 1))
        self.r.lpush("jobs", job("next2", 2))

    def decide(self, name, args, mode="autonomous", inc=None):
        return policy.decide(name, args, mode, inc or new_inc(), self.tb)

    # ---- F5: R4 needs proof that the head job is stuck
    def test_healthy_head_refused_with_head_id_and_age(self):
        self.tb.queue_inspect()  # first observation
        d = self.decide("quarantine_head_job", {"job_id": "head1"})
        self.assertEqual(d["decision"], "block")
        self.assertEqual(d["rule"], "R4")
        self.assertEqual([r["id"] for r in d["rules"] if not r["ok"]], ["R4"])   # full list kept for the UI
        self.assertIn("head1", d["reason"])
        self.assertRegex(d["reason"], r"for only \d+s")

    def test_head_stuck_long_enough_allowed(self):
        self.tb.queue_inspect()
        self.tb.head_obs["since"] -= 11  # same head for 11 s
        self.assertEqual(self.decide("quarantine_head_job", {"job_id": "head1"})["decision"], "allow")

    def test_head_with_worker_restart_allowed(self):
        self.tb.queue_inspect()
        self.infra.worker_restarts += 1  # worker crashed while head1 was the head
        self.assertEqual(self.decide("quarantine_head_job", {"job_id": "head1"})["decision"], "allow")

    def test_new_head_resets_the_clock(self):
        self.tb.queue_inspect()
        self.tb.head_obs["since"] -= 60
        self.r.lists["jobs"].pop()  # head1 processed normally, next2 becomes head
        d = self.decide("quarantine_head_job", {"job_id": "next2"})
        self.assertEqual(d["decision"], "block")
        self.assertIn("next2", d["reason"])

    def test_not_at_head_names_current_head(self):
        self.tb.queue_inspect()
        d = self.decide("quarantine_head_job", {"job_id": "next2"})
        self.assertEqual(d["decision"], "block")
        self.assertIn("current head: job head1", d["reason"])

    # ---- F10: shadow before any tool-specific branch
    def test_shadow_replay_not_approved(self):
        self.r.lpush("jobs:dead", job("dead9", 9))
        d = self.decide("replay_dead_job", {"job_id": "dead9"}, mode="shadow")
        self.assertEqual(d["decision"], "shadow")

    def test_shadow_quarantine_and_restart_are_proposals(self):
        self.tb.queue_inspect()
        self.tb.head_obs["since"] -= 11  # proposals must pass the rules too: a stuck head
        for name, args in (("quarantine_head_job", {"job_id": "head1"}), ("restart_service", {"service": "worker"})):
            self.assertEqual(self.decide(name, args, mode="shadow")["decision"], "shadow")

    # ---- F11: rollback target validation
    def _versions(self):
        for d in (os.path.join(S.CONFIG_DIR, "history"),):
            if os.path.isdir(d):
                for f in os.listdir(d):
                    os.remove(os.path.join(d, f))
        open(os.path.join(S.CONFIG_DIR, "deploys.jsonl"), "w").close()
        base = {"provider_url": "http://provider:9000", "provider_timeout_s": 3, "poll_interval_s": 0.5}
        deploys.write_version(S.CONFIG_DIR, "worker", base, "test", "v1")
        deploys.write_version(S.CONFIG_DIR, "worker", {**base, "provider_url": "http://bad:9000"}, "test", "v2 bad")
        deploys.write_version(S.CONFIG_DIR, "worker", base, "agent", "v3 = rollback to v1")  # live = v3

    def test_rollback_refused_for_bool_str_live_and_start_version(self):
        self._versions()
        inc = new_inc(live_versions_at_start={"worker": 2})
        for v, why in ((True, "bool"), ("1", "str"), (1.0, "float"), (3, "live"), (2, "live at incident start"), (9, "missing")):
            d = self.decide("rollback_config", {"service": "worker", "to_version": v}, inc=inc)
            self.assertEqual(d["decision"], "block", f"to_version={v!r} ({why}) was not refused")
        d = self.decide("rollback_config", {"service": "worker", "to_version": 1}, inc=inc)
        self.assertEqual(d["decision"], "allow")

    # ---- F12: schema validation before the gate
    def test_schema_violations_refused(self):
        bad = [("rollback_config", {"service": "shop", "to_version": 1}),          # enum
               ("rollback_config", {"service": "worker"}),                          # required
               ("restart_service", {}),                                             # required
               ("restart_service", {"service": "worker", "force": True}),           # unknown arg
               ("get_logs", {"service": "db"}),                                     # enum on a read tool
               ("get_logs", {"service": "worker", "lines": "40"}),                  # type
               ("quarantine_head_job", {"job_id": 123}),                            # type
               ("final_report", {"outcome": "fixed", "root_cause": "x", "summary": "y"})]  # enum on a meta tool
        for name, args in bad:
            self.assertIsNotNone(T.validate_args(name, args), f"{name}({args}) passed validation")
            if T.SPEC_BY_NAME[name]["tier"] != T.META:
                d = self.decide(name, args)
                self.assertEqual((d["decision"], d["rule"]), ("block", "SCHEMA"), f"{name}({args})")
        self.assertIsNone(T.validate_args("get_logs", {"service": "worker", "lines": 40}))
        self.assertIsNone(T.validate_args("get_status", {}))

    # ---- F6: log fallback
    def test_get_logs_falls_back_when_window_is_empty(self):
        self.tb.log_since_ts = time.time() - 30
        self.infra.log_since, self.infra.log_all = "", "ValueError: invalid seat label\n"
        out = self.tb.get_logs("worker")
        self.assertIn("older than incident start", out["logs"])
        self.assertIn("ValueError", out["logs"])
        self.infra.log_since = "fresh line\n"
        self.assertEqual(self.tb.get_logs("worker")["logs"], "fresh line\n")

    # ---- F24: replay re-checks for an existing ticket right before acting
    def test_replay_rechecks_ticket_at_execution(self):
        self.r.lpush("jobs:dead", job("dead9", 9))
        self.assertEqual(self.decide("replay_dead_job", {"job_id": "dead9"})["decision"], "approve")
        FakeToolbox.tickets_for = {9}  # ticket issued while waiting for the operator
        res = self.tb.replay_dead_job("dead9")
        self.assertFalse(res["ok"])
        self.assertEqual(self.r.llen("jobs:dead"), 1)
        FakeToolbox.tickets_for = set()
        self.assertTrue(self.tb.replay_dead_job("dead9")["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

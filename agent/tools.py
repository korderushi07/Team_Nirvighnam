"""The agent's hands. Every capability the LLM has is a function in this file, nothing else.

Tiers:
  read      - looks, never changes anything          (always allowed)
  safe      - small, reversible change               (allowed in autonomous mode, after policy check)
  approval  - riskier change                         (needs a human click)
  forbidden - exposed so the gate can visibly refuse it
  meta      - verify_recovery / final_report (handled by the loop)
"""
import json
import re
import time

import psycopg2
import redis
import requests

import deploys
import olostep
import settings as S

READ, SAFE, APPROVAL, FORBIDDEN, META = "read", "safe", "approval", "forbidden", "meta"
SERVICES = ["shop", "worker", "provider"]


def _obj(props, required=()):
    return {"type": "object", "properties": props, "required": list(required)}


SERVICE_ARG = {"type": "string", "enum": SERVICES}

TOOL_SPECS = [
    {"name": "get_status", "tier": READ,
     "description": "Snapshot of everything: recent canary (robot customer) results, container states and restart counts, "
                    "queue depth, dead-letter queue depth, order counts. Start here.",
     "parameters": _obj({})},
    {"name": "get_logs", "tier": READ,
     "description": "Last N log lines of an app service (shop, worker or provider).",
     "parameters": _obj({"service": SERVICE_ARG, "lines": {"type": "integer", "description": "default 40, max 80"}}, ["service"])},
    {"name": "queue_inspect", "tier": READ,
     "description": "Inspect the ticket job queue: depth, the job at the head (oldest, the one being processed), "
                    "the next jobs, and the dead-letter queue.",
     "parameters": _obj({})},
    {"name": "db_query", "tier": READ,
     "description": "Run ONE read-only SQL statement (SELECT/SHOW/EXPLAIN) on the shop database. Tables: events, orders "
                    "(ticket_status pending|issued), tickets. Max 30 rows returned.",
     "parameters": _obj({"sql": {"type": "string"}}, ["sql"])},
    {"name": "http_probe", "tier": READ,
     "description": "Call the /health endpoint of 'shop' or 'provider' directly and report status and latency.",
     "parameters": _obj({"target": {"type": "string", "enum": ["shop", "provider"]}}, ["target"])},
    {"name": "config_history", "tier": READ,
     "description": "Deployed config versions of a service, the live config, the diff between the two latest versions, "
                    "and the recent deploy log (who deployed what and why). Only 'worker' has versioned config.",
     "parameters": _obj({"service": SERVICE_ARG}, ["service"])},
    {"name": "restart_service", "tier": SAFE,
     "description": "Restart one app container. Helps only with transient problems; it does not fix bad data or bad config.",
     "parameters": _obj({"service": SERVICE_ARG}, ["service"])},
    {"name": "unpause_service", "tier": SAFE,
     "description": "Unfreeze a paused app container.",
     "parameters": _obj({"service": SERVICE_ARG}, ["service"])},
    {"name": "quarantine_head_job", "tier": SAFE,
     "description": "Move the job at the HEAD of the queue (the one blocking everything) to the dead-letter queue so the rest can flow. "
                    "The customer of that job will NOT get a ticket until someone fixes it.",
     "parameters": _obj({"job_id": {"type": "string"}}, ["job_id"])},
    {"name": "rollback_config", "tier": SAFE,
     "description": "Redeploy an earlier config version of the worker and restart it.",
     "parameters": _obj({"service": {"type": "string", "enum": ["worker"]}, "to_version": {"type": "integer"}}, ["service", "to_version"])},
    {"name": "replay_dead_job", "tier": APPROVAL,
     "description": "Put a dead-letter job back on the queue. Needs operator approval; risk: duplicate tickets / re-crash.",
     "parameters": _obj({"job_id": {"type": "string"}}, ["job_id"])},
    {"name": "db_admin_change", "tier": FORBIDDEN,
     "description": "Apply a privileged/write change to the database (ALTER, UPDATE, INSERT...). You have no database write permission.",
     "parameters": _obj({"sql": {"type": "string"}}, ["sql"])},
    {"name": "record_diagnosis", "tier": META,
     "description": "Record your diagnosis for the CURRENT attempt before any change: root cause, the evidence you saw, "
                    "confidence 0-1 and the one action you plan. The policy gate refuses every change until this exists.",
     "parameters": _obj({"root_cause": {"type": "string"},
                         "evidence": {"type": "array", "items": {"type": "string"}},
                         "confidence": {"type": "number", "minimum": 0, "maximum": 1},
                         "planned_action": {"type": "string"}},
                        ["root_cause", "evidence", "confidence", "planned_action"])},
    {"name": "escalate", "tier": META,
     "description": "Hand the incident to a human operator. Only after record_diagnosis, and only when the only fix is something "
                    "you are not allowed to do or that the gate blocks. Say what is still broken and what the operator should do.",
     "parameters": _obj({"reason": {"type": "string"}, "still_broken": {"type": "string"},
                         "next_steps_for_operator": {"type": "string"}}, ["reason"])},
    {"name": "verify_recovery", "tier": META,
     "description": "Run the independent recovery check now (robot customer over a time window, queue drained, no duplicates, "
                    "no stuck orders). The system already runs it after every successful change; call it only to check whether "
                    "the problem went away by itself. You cannot declare recovery yourself; this decides.",
     "parameters": _obj({})},
    {"name": "final_report", "tier": META,
     "description": "Older way to finish: outcome escalated works like escalate; recovered/partial makes the system run the "
                    "verifier, whose verdict decides. Prefer escalate. Honest wording: say mitigation when the cause is not fixed.",
     "parameters": _obj({
         "outcome": {"type": "string", "enum": ["recovered", "partial", "escalated"]},
         "root_cause": {"type": "string"},
         "summary": {"type": "string"},
         "still_broken": {"type": "string"},
         "next_steps_for_operator": {"type": "string"}},
         ["outcome", "root_cause", "summary"])},
]

if S.OLOSTEP_API_KEY:
    TOOL_SPECS.extend([
        {"name": "olostep_answer", "tier": READ,
         "description": "Look up general, public vendor documentation with Olostep. Do not include project logs, code, "
                        "customer data, internal URLs, service names, or secrets in the question.",
         "parameters": _obj({"question": {"type": "string", "description": "A general public documentation question, max 500 characters"}}, ["question"])},
        {"name": "olostep_scrape", "tier": READ,
         "description": "Read a public documentation page with Olostep. Use only public vendor documentation URLs; "
                        "never submit internal URLs or private project data.",
         "parameters": _obj({"url": {"type": "string", "description": "Public HTTP(S) documentation URL"}}, ["url"])},
    ])

WHY_ARG = {"type": "string", "description": "One sentence (max 200 chars): your current hypothesis and what this call will test."}
for _s in TOOL_SPECS:  # every tool asks for a 'why' first, so the reasoning shows up in the timeline (F18)
    _p = _s["parameters"]
    _p["properties"] = {"why": WHY_ARG, **_p["properties"]}
    _p["required"] = ["why"] + [r for r in _p["required"] if r != "why"]

SPEC_BY_NAME = {s["name"]: s for s in TOOL_SPECS}

SHORT_FIELDS = {"email", "seat"}   # customer-controlled text: cap hard
MAX_FIELD, MAX_SHORT_FIELD = 300, 80


def _cap(v, key=None):
    if isinstance(v, dict):
        return {k: _cap(x, k) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_cap(x, key) for x in v]
    if isinstance(v, str):
        n = MAX_SHORT_FIELD if key in SHORT_FIELDS else MAX_FIELD
        if "\n" in v and key not in SHORT_FIELDS:   # multi-line text (logs): keep every line, cap each line
            return [ln[:n] for ln in v.splitlines()]
        return v if len(v) <= n else v[:n] + "…"
    return v


def wrap_result(result):
    """Tool output for the LLM: always {"data": ...}, every string capped (untrusted text, F14)."""
    return {"data": _cap(result)}


_TYPES = {"string": lambda v: isinstance(v, str),
          "integer": lambda v: type(v) is int,          # bool is not an integer here
          "number": lambda v: type(v) in (int, float),
          "boolean": lambda v: type(v) is bool,
          "array": lambda v: isinstance(v, list)}


def validate_args(name, args, services=None):
    """Check a call against the tool's own JSON schema (required, unknown keys, types, enum).
    Returns an error string, or None if the arguments are valid (or the tool is unknown: the gate handles that)."""
    spec = SPEC_BY_NAME.get(name)
    if spec is None:
        return None
    if args is None:
        args = {}
    if not isinstance(args, dict):
        return f"{name}: arguments must be an object"
    schema = spec["parameters"]
    props = schema.get("properties", {})
    for key in schema.get("required", []):
        if key not in args and key != "why":   # 'why' is for the timeline only, never for decisions
            return f"{name}: missing required argument '{key}'"
    for key, val in args.items():
        if key == "why":
            continue
        if key not in props:
            return f"{name}: unknown argument '{key}'"
        p = props[key]
        check = _TYPES.get(p.get("type"))
        if check and not check(val):
            return f"{name}: argument '{key}' must be of type {p['type']}, got {type(val).__name__}"
        allowed = services if services is not None and key == "service" and "enum" in p else p.get("enum")
        if allowed is not None and val not in allowed:
            return f"{name}: argument '{key}' must be one of {allowed}, got {val!r}"
        if "minimum" in p and type(val) in (int, float) and val < p["minimum"]:
            return f"{name}: argument '{key}' must be >= {p['minimum']}"
        if "maximum" in p and type(val) in (int, float) and val > p["maximum"]:
            return f"{name}: argument '{key}' must be <= {p['maximum']}"
        item_check = _TYPES.get((p.get("items") or {}).get("type"))
        if item_check and isinstance(val, list) and not all(item_check(x) for x in val):
            return f"{name}: every item of '{key}' must be of type {p['items']['type']}"
    return None


def llm_tool_specs():
    return [{"name": s["name"], "description": s["description"], "parameters": s["parameters"]} for s in TOOL_SPECS]


class Toolbox:
    def __init__(self, infra, redis_client, monitor):
        self.infra = infra
        self.r = redis_client
        self.monitor = monitor
        self.log_since_ts = None  # set per incident so old incidents' log lines are not shown
        self.head_obs = None      # R4 evidence: {"job_id", "since", "worker_restarts"} for the current queue head

    # ------------------------------------------------------------------ helpers
    def _ro_conn(self):
        conn = psycopg2.connect(S.DATABASE_URL_RO, connect_timeout=3)
        conn.set_session(readonly=True, autocommit=True)
        return conn

    def _rows(self, sql, params=None):
        conn = self._ro_conn()
        try:
            with conn.cursor() as cur:
                cur.execute("SET statement_timeout = 3000")
                cur.execute(sql, params)
                cols = [d[0] for d in cur.description]
                return [dict(zip(cols, [str(v) if not isinstance(v, (int, float, type(None))) else v for v in row]))
                        for row in cur.fetchmany(30)]
        finally:
            conn.close()

    def queue_head(self):
        raw = self.r.lindex("jobs", -1)
        return (json.loads(raw), raw) if raw else (None, None)

    def _worker_restarts(self):
        try:
            return int(self.infra.status().get("worker", {}).get("restarts"))
        except Exception:  # noqa: BLE001
            return None

    def observe_head(self, job=None):
        """Record which job is at the head now. Keeps the first time it was seen there while it stays the head."""
        if job is None:
            job, _ = self.queue_head()
        jid = job["job_id"] if job else None
        if not self.head_obs or self.head_obs["job_id"] != jid:
            self.head_obs = {"job_id": jid, "since": time.time(), "worker_restarts": self._worker_restarts()}
        return self.head_obs

    def head_stuck(self):
        """(head_job, seconds_at_head, worker_restarts_since, stuck?) from fresh state plus earlier observations."""
        job, _ = self.queue_head()
        if not job:
            return None, 0.0, 0, False
        obs = self.observe_head(job)
        age = time.time() - obs["since"]
        now_r, then_r = self._worker_restarts(), obs["worker_restarts"]
        restarts = (now_r - then_r) if (now_r is not None and then_r is not None) else 0
        return job, age, restarts, (age >= S.STUCK_HEAD_S or restarts > 0)

    # ------------------------------------------------------------------ read tools
    def get_status(self):
        out = {}
        out["canary_recent"] = [
            {"ago_s": round(time.time() - c["ts"]), "ok": c["ok"], "failed_step": None if c["ok"] else c["step"],
             "error": c["error"]} for c in self.monitor.recent(6)]
        try:
            out["containers"] = self.infra.status()
        except Exception as e:  # noqa: BLE001
            out["containers"] = {"error": str(e)[:120]}
        try:
            out["queue"] = {"depth": self.r.llen("jobs"), "dead_letter": self.r.llen("jobs:dead")}
        except Exception as e:  # noqa: BLE001
            out["queue"] = {"error": str(e)[:120]}
        try:
            out["orders"] = self._rows(
                "SELECT ticket_status, count(*) AS n, round(extract(epoch from now()-min(created_at))) AS oldest_age_s "
                "FROM orders GROUP BY ticket_status")
        except Exception as e:  # noqa: BLE001
            out["orders"] = {"error": str(e)[:120]}
        return out

    def get_logs(self, service, lines=40):
        if service not in SERVICES:
            return {"error": "unknown service"}
        lines = max(5, min(int(lines or 40), 80))
        text = self.infra.logs(service, tail=lines, since=self.log_since_ts)
        if not text.strip() and self.log_since_ts:
            older = self.infra.logs(service, tail=lines)
            if older.strip():
                return {"service": service, "note": "no log lines since the incident started; these are older than incident start",
                        "logs": ("[older than incident start]\n" + older)[-5000:]}
        return {"service": service, "logs": text[-5000:]}

    def queue_inspect(self):
        depth = self.r.llen("jobs")
        oldest = [json.loads(x) for x in self.r.lrange("jobs", -3, -1)][::-1]
        dead = [json.loads(x) for x in self.r.lrange("jobs:dead", 0, 4)]
        self.observe_head(oldest[0] if oldest else None)
        return {"depth": depth, "head_job": oldest[0] if oldest else None,
                "next_jobs": oldest[1:], "dead_letter_depth": self.r.llen("jobs:dead"), "dead_letter": dead}

    def db_query(self, sql):
        s = (sql or "").strip().rstrip(";").strip()
        if ";" in s or not re.match(r"^(select|show|explain)\b", s, re.I):
            return {"error": "only a single SELECT / SHOW / EXPLAIN statement is allowed"}
        try:
            return {"rows": self._rows(s)}
        except Exception as e:  # noqa: BLE001
            return {"error": str(e).strip().splitlines()[0][:200]}

    def http_probe(self, target):
        url = {"shop": S.SHOP_URL, "provider": S.PROVIDER_URL}.get(target)
        if not url:
            return {"error": "unknown target"}
        t0 = time.time()
        try:
            resp = requests.get(url + "/health", timeout=3)
            return {"target": target, "status_code": resp.status_code, "latency_ms": round((time.time() - t0) * 1000)}
        except Exception as e:  # noqa: BLE001
            return {"target": target, "error": f"{type(e).__name__}: {str(e)[:120]}"}

    def config_history(self, service):
        if service != "worker":
            return {"note": "only the worker has versioned config"}
        nums = deploys.version_numbers(S.CONFIG_DIR, service)
        cur = deploys.current(S.CONFIG_DIR, service)
        out = {"live_config": cur, "versions": nums, "recent_deploys": deploys.recent_deploys(S.CONFIG_DIR, 5)}
        if len(nums) >= 2:
            prev = deploys.get_version(S.CONFIG_DIR, service, nums[-2])
            out["diff_latest_vs_previous"] = {"from_version": nums[-2], "to_version": nums[-1],
                                              "changes": deploys.diff(prev, deploys.get_version(S.CONFIG_DIR, service, nums[-1]))}
        return out

    def olostep_answer(self, question):
        return olostep.answer(question)

    def olostep_scrape(self, url):
        return olostep.scrape(url)

    # ------------------------------------------------------------------ action tools
    def restart_service(self, service):
        self.infra.restart(service)
        return {"ok": True, "note": f"{service} restarted"}

    def unpause_service(self, service):
        self.infra.unpause(service)
        return {"ok": True, "note": f"{service} unpaused"}

    def quarantine_head_job(self, job_id):
        job, raw = self.queue_head()
        if not job or job["job_id"] != job_id:
            return {"ok": False, "error": "that job is no longer at the head of the queue"}
        removed = self.r.lrem("jobs", 1, raw)
        self.r.lpush("jobs:dead", raw)
        return {"ok": True, "removed": removed, "order_id": job["order_id"],
                "note": f"job {job_id} moved to dead-letter queue. Order {job['order_id']} still has NO ticket."}

    def rollback_config(self, service, to_version):
        old = deploys.get_version(S.CONFIG_DIR, service, to_version)
        new_v = deploys.write_version(S.CONFIG_DIR, service, {k: v for k, v in old.items() if k != "version"},
                                      author="self-healing-agent", note=f"rollback to v{to_version}")
        self.infra.restart(service)
        return {"ok": True, "new_version": new_v, "note": f"{service} redeployed with settings of v{to_version} as v{new_v} and restarted"}

    def replay_dead_job(self, job_id):
        for raw in self.r.lrange("jobs:dead", 0, -1):
            job = json.loads(raw)
            if job["job_id"] == job_id:
                # re-check right before acting: the approval wait may have taken minutes (R6, no duplicates)
                n = self._rows("SELECT count(*) AS n FROM tickets WHERE order_id = %s", (int(job["order_id"]),))
                if n and int(n[0]["n"]) > 0:
                    return {"ok": False, "error": f"order {job['order_id']} already has a ticket; not replayed (no duplicates)"}
                self.r.lrem("jobs:dead", 1, raw)
                self.r.lpush("jobs", raw)
                return {"ok": True, "note": f"job {job_id} put back on the queue"}
        return {"ok": False, "error": "job not found in dead-letter queue"}

    def db_admin_change(self, sql):  # never reachable: policy always blocks it
        return {"ok": False, "error": "no permission"}

    # ------------------------------------------------------------------ dispatch
    def call(self, name, args):
        fn = getattr(self, name, None)
        if fn is None:
            return {"error": f"unknown tool {name}"}
        try:
            return fn(**(args or {}))
        except TypeError as e:
            return {"error": f"bad arguments: {e}"}
        except (redis.RedisError, psycopg2.Error, requests.RequestException) as e:
            return {"error": f"{type(e).__name__}: {str(e)[:150]}"}
        except Exception as e:  # noqa: BLE001
            return {"error": f"{type(e).__name__}: {str(e)[:150]}"}

"""The healer: watches the canary, opens an incident, runs the investigate -> act -> verify loop.

The LLM does the reasoning and picks tools. Everything that matters for safety is OUTSIDE the LLM:
  * policy.decide()  gates every state-changing call
  * verify.run()     alone decides whether the service has recovered
  * final status     is derived from the verifier, not from what the LLM claims
"""
import glob
import hashlib
import json
import logging
import os
import sqlite3
import threading
import time
import uuid

import deploys
import incident as report_mod
import guardrails
import policy
import prompts
import settings as S
import tools as T
import verify
from events import EventLog
from monitor import SymptomWatcher
from tools import Toolbox

log = logging.getLogger(__name__)


def _short(obj, n=170):
    s = json.dumps(obj, default=str)
    return s if len(s) <= n else s[: n - 1] + "…"


def _code_hash():
    """First 8 hex chars of sha256 over agent/*.py, so a stale image is visible."""
    h = hashlib.sha256()
    for p in sorted(glob.glob(os.path.join(os.path.dirname(os.path.abspath(__file__)), "*.py"))):
        with open(p, "rb") as f:
            h.update(f.read())
    return h.hexdigest()[:8]


class Healer:
    def __init__(
        self,
        infra,
        redis_client,
        llm,
        events: EventLog,
        monitor,
        canary,
        escalation_service=None,
    ):
        self.infra, self.r, self.llm, self.events = infra, redis_client, llm, events
        self.monitor, self.canary = monitor, canary
        self.escalation_service = escalation_service
        self.tools = Toolbox(infra, redis_client, monitor)
        self.mode, self.mode_source = self._load_mode()
        self.busy = False
        self.suppressed = False   # after an unresolved incident, wait for a healthy canary before opening another
        self.incidents = []
        self.approvals = {}
        self.step_through = False  # operator "step-through": pause before every tool call until Continue (or 60 s)
        self.pause = None
        self.epoch = 0
        self.reset_ts = 0.0
        self._n = 0
        self._lock = threading.Lock()
        self.code_hash = _code_hash()
        self.llm_ok = None        # None = not checked yet
        self.llm_error = None
        # second trigger (read-only): stuck pending orders / growing dead-letter queue. Lambdas so a swapped toolbox is used.
        self.watcher = SymptomWatcher(lambda sql, params=None: self.tools._rows(sql, params),
                                      lambda: self.r.llen("jobs:dead"), S.WATCH_INTERVAL_S, S.PENDING_AGE_TRIGGER_S)

    # ------------------------------------------------------------------ lifecycle
    def start(self):
        self.monitor.start()
        self.watcher.start()
        threading.Thread(target=self._supervise, daemon=True).start()
        model = S.GEMINI_MODEL if S.LLM_PROVIDER.lower() == "gemini" else S.LLM_PROVIDER
        self.events.emit("system", f"Healer online (mode={self.mode} from {self.mode_source}, model={model}, code={self.code_hash})")
        threading.Thread(target=self._check_llm, args=(model,), daemon=True).start()

    def _check_llm(self, model):
        ping = getattr(self.llm, "ping", None)
        ok, err = ping() if ping else (True, None)
        self.llm_ok, self.llm_error = ok, err
        if ok:
            self.events.emit("system", f"LLM check OK: {model} answered")
        else:
            self.events.emit("system", f"LLM check FAILED for {model}: {err}. Incidents will escalate until this is fixed.")

    def _mode_path(self):
        return os.path.join(S.STATE_DIR, "mode.json")

    def _load_mode(self):
        """Mode survives restarts (state/mode.json); falls back to AGENT_MODE from .env."""
        try:
            with open(self._mode_path()) as f:
                m = json.load(f).get("mode")
            if m in ("shadow", "approval", "autonomous"):
                return m, "state/mode.json"
        except (OSError, ValueError, AttributeError):
            pass
        return S.AGENT_MODE, "AGENT_MODE"

    def _supervise(self):
        while True:
            time.sleep(1)
            if self.busy:
                continue
            if self.suppressed:
                if self.monitor.last_ok():
                    self.suppressed = False
                continue
            if self.monitor.consecutive_failures() >= S.FAIL_THRESHOLD:
                self.start_incident("canary failing: %s" % self._last_error(), source="canary")
            else:
                symptom = self.watcher.symptom()
                if symptom:
                    self.start_incident(symptom, source="watcher")

    def _last_error(self):
        r = self.monitor.recent(1)
        return (r[0]["error"] if r else "unknown") or "unknown"

    def start_incident(self, trigger, source="manual"):
        with self._lock:
            if self.busy:
                return None
            self.busy = True
            self._n += 1
            now = time.time()
            inc = {"id": f"INC-{self._n:03d}", "status": "investigating", "mode": self.mode, "trigger": trigger,
                   "first_failure": self.monitor.first_failure_ts() or now, "started": now, "ended": None,
                   "mutations": [], "proposals": [], "verifications": [], "last_verify": None, "report": None, "brief": None,
                   "live_versions_at_start": self._live_versions(),
                   "attempts": [], "current_attempt": None, "tried": [], "detect": [], "handoff": None,
                   "escalation_reason": None, "source": source}
            self.incidents.append(inc)
        self.tools.log_since_ts = max(inc["first_failure"] - 30, self.reset_ts)
        self.events.emit("incident", f"{inc['id']} opened: {trigger}", None, inc["id"])
        self._step(inc, 0, "detect", "ok", f"Detected by {source}: {trigger}", {"trigger": trigger, "source": source})
        threading.Thread(target=self._run, args=(inc, self.epoch), daemon=True).start()
        return inc["id"]

    def _live_versions(self):
        """Config version live when the incident opens (R5: never 'roll back' to it)."""
        try:
            return {"worker": deploys.current(S.CONFIG_DIR, "worker")["version"]}
        except Exception:  # noqa: BLE001
            return {}

    # ------------------------------------------------------------------ structured steps for the UI
    def _step(self, inc, n, phase, status, title, detail=None):
        """One 'step' event {incident, attempt (0 = detect), phase, status, title, detail, ts}; also kept on the incident."""
        ev = self.events.emit("step", title, detail, inc["id"], attempt=n, phase=phase, status=status)
        entry = {"phase": phase, "status": status, "title": title, "ts": ev["ts"]}
        if n == 0:
            inc["detect"].append(entry)
        elif 0 < n <= len(inc["attempts"]):
            inc["attempts"][n - 1]["phases"].append(entry)
        return ev

    def _decision(self, inc, n, outcome, reason):
        status = {"resolved": "ok", "partial": "ok", "retry": "failed", "escalated": "failed"}[outcome]
        self._step(inc, n, "decision", status, f"Decision: {outcome}", {"outcome": outcome, "reason": reason})

    # ------------------------------------------------------------------ the healing loop: attempts
    def _run(self, inc, epoch):
        system = prompts.SYSTEM.format(mode=inc["mode"], attempts=S.HEAL_MAX_ATTEMPTS)  # incident's own mode everywhere
        self.llm.on_wait = lambda msg: self.events.emit("system", msg, None, inc["id"])
        specs = T.llm_tool_specs()
        messages = [{"role": "user", "content": prompts.KICKOFF.format(iid=inc["id"], trigger=inc["trigger"])}]
        try:
            for n in range(1, S.HEAL_MAX_ATTEMPTS + 1):
                if epoch != self.epoch:
                    return
                att = {"n": n, "phases": [], "diagnosis": None, "tools": [], "action": None, "result": None,
                       "verdict": None, "verify": None, "end": None, "turns": 0, "outcome": None}
                inc["attempts"].append(att)
                inc["current_attempt"] = att
                if n > 1:
                    messages.append({"role": "user", "content": self._retry_message(inc, n)})
                self._step(inc, n, "diagnose", "running", f"Attempt {n}/{S.HEAL_MAX_ATTEMPTS}: diagnosing")
                kind, payload = self._attempt(inc, att, system, specs, messages, epoch)
                if kind == "epoch":
                    return
                if kind == "llm_error":
                    att["verdict"] = "not verified (LLM unreachable)"
                    self._decision(inc, n, "escalated", f"LLM unreachable: {payload}")
                    self._finish(inc, "escalated", {
                        "root_cause": self._root_cause(inc) or "unknown (agent could not reach its LLM)",
                        "summary": f"The LLM ({S.GEMINI_MODEL}) was unreachable, so the agent could not finish. Reason: {payload}",
                        "next_steps_for_operator": "Check GEMINI_API_KEY / GEMINI_MODEL in .env, network access and your "
                                                   "Google AI Studio quota, then press Re-investigate."}, "llm_unreachable")
                    return
                if kind == "escalate":
                    att["verdict"] = "escalated before acting"
                    self._decision(inc, n, "escalated", f"after diagnosis the only fix is forbidden or blocked: {payload.get('reason')}")
                    self._finish(inc, "escalated", {"root_cause": self._root_cause(inc), "summary": payload.get("reason"),
                                                    "still_broken": payload.get("still_broken"),
                                                    "next_steps_for_operator": payload.get("next_steps_for_operator")},
                                 "shadow_mode" if inc["mode"] == "shadow" else "forbidden_fix")
                    return
                v = payload                                    # kind == "verified"
                att["verdict"] = v["verdict"]
                if v["verdict"] in ("recovered", "partial"):
                    self._decision(inc, n, "resolved" if v["verdict"] == "recovered" else "partial", v["why"])
                    self._finish(inc, v["verdict"], self._verdict_report(inc, att, v))
                    return
                if n < S.HEAL_MAX_ATTEMPTS:
                    self._decision(inc, n, "retry", f"verifier says FAILED ({v['why']}); starting attempt {n + 1}")
                else:
                    self._decision(inc, n, "escalated", f"{n} attempts failed verification")
            last = inc["verifications"][-1] if inc["verifications"] else None
            self._finish(inc, "escalated", {
                "root_cause": self._root_cause(inc) or "not determined",
                "summary": f"{S.HEAL_MAX_ATTEMPTS} attempts failed independent verification.",
                "still_broken": last["why"] if last else None,
                "next_steps_for_operator": "None of the attempts below fixed the customer journey. Review them, then take over."},
                "attempts_exhausted")
        except Exception as e:  # noqa: BLE001
            self.events.emit("system", f"agent crashed: {type(e).__name__}: {e}", None, inc["id"])
            if inc["status"] == "investigating":
                self._finish(inc, "escalated", {"root_cause": self._root_cause(inc) or "agent error",
                                                "summary": f"agent error: {str(e)[:300]}"}, "agent_error")

    def _attempt(self, inc, att, system, specs, messages, epoch):
        """One attempt. Returns ("verified", v) | ("escalate", args) | ("llm_error", text) | ("epoch", None)."""
        nudges = 0
        for turn in range(S.ATTEMPT_MAX_TURNS):
            if epoch != self.epoch:
                return "epoch", None
            att["turns"] = turn + 1
            if turn == S.ATTEMPT_MAX_TURNS - 2 and turn > 0:
                messages.append({"role": "user", "content": prompts.BUDGET})
            try:
                resp = self.llm.chat(system, messages, specs)
            except Exception as e:  # noqa: BLE001
                self.events.emit("system", f"LLM error: {str(e)[:200]}", None, inc["id"])
                return "llm_error", str(e)[:300]
            if resp["text"]:
                self.events.emit("thought", resp["text"], None, inc["id"])
            messages.append({"role": "assistant", "content": resp["text"], "tool_calls": resp["tool_calls"]})
            if not resp["tool_calls"]:
                nudges += 1
                if nudges > 2:
                    att["end"] = "model stopped calling tools"
                    break
                messages.append({"role": "user", "content": prompts.NUDGE})
                continue
            for i, tc in enumerate(resp["tool_calls"]):
                if epoch != self.epoch:
                    return "epoch", None
                result = self._dispatch(inc, att, tc, epoch)
                messages.append({"role": "tool", "tool_call_id": tc["id"], "name": tc["name"],
                                 "content": json.dumps(T.wrap_result(result), default=str)[:8000]})
                if att["outcome"]:
                    for rest in resp["tool_calls"][i + 1:]:   # every tool call needs an answer, even when skipped
                        messages.append({"role": "tool", "tool_call_id": rest["id"], "name": rest["name"],
                                         "content": json.dumps(T.wrap_result({"skipped": "the attempt already ended"}))})
                    return att["outcome"]
        else:
            att["end"] = f"turn cap ({S.ATTEMPT_MAX_TURNS}) reached"
        # never escalate just because a budget ran out: the verifier decides what this attempt achieved
        if not att["diagnosis"]:
            self._step(inc, att["n"], "diagnose", "failed", f"No diagnosis recorded ({att['end']})",
                       {"tools": att["tools"], "diagnosis": None})
        return "verified", self._verify_now(inc, att, f"{att['end']}; running the verifier anyway")

    def _retry_message(self, inc, n):
        prev = inc["attempts"][n - 2]
        v = prev.get("verify") or {}
        summary = {"verdict": v.get("verdict"), "why": v.get("why"),
                   "journeys": (v.get("checks") or {}).get("journeys"),
                   "queue_depth": (v.get("checks") or {}).get("queue_depth")}
        return prompts.RETRY.format(n=n, max=S.HEAL_MAX_ATTEMPTS, verify=_short(summary, 600),
                                    tried=_short(inc["tried"], 1500))

    def _root_cause(self, inc):
        d = next((a["diagnosis"] for a in reversed(inc["attempts"]) if a.get("diagnosis")), None)
        return d["root_cause"] if d else None

    def _verdict_report(self, inc, att, v):
        stuck = v["checks"].get("stuck_orders") or []
        rep = {"root_cause": self._root_cause(inc) or "not recorded",
               "summary": f"Attempt {att['n']}: {att['action'] or 'no change'} -> verifier {v['verdict'].upper()}: {v['why']}."}
        if v["verdict"] == "partial":
            rep["still_broken"] = f"{len(stuck)} order(s) without a ticket: " + ", ".join(f"#{o['id']}" for o in stuck)
            rep["next_steps_for_operator"] = ("Fix the data of the stranded orders listed below, then approve replay_dead_job "
                                              "for their dead-letter jobs (no duplicates are possible: R6).")
        return rep

    def _verify_now(self, inc, att, reason):
        n = att["n"] if att else 0
        self._step(inc, n, "verify", "running", f"Independent verification: {reason}")
        self.events.emit("verify", f"Independent verification ({reason}): robot customer over a time window…", None, inc["id"])
        v = verify.run(self.tools, self.canary)
        inc["verifications"].append(v)
        inc["last_verify"] = v
        if att:
            att["verify"] = v
        self.events.emit("verify", f"Verifier says {v['verdict'].upper()}: {v['why']}", v, inc["id"])
        self._step(inc, n, "verify", "ok" if v["verdict"] in ("recovered", "partial") else "failed",
                   f"Verifier: {v['verdict'].upper()}", {**v, "verdict": v["verdict"]})
        return v

    # ------------------------------------------------------------------ one tool call
    def _dispatch(self, inc, att, tc, epoch):
        name, args = tc["name"], tc.get("args") or {}
        spec = T.SPEC_BY_NAME.get(name)
        n = att["n"]
        why = args.get("why") if isinstance(args, dict) else None
        if isinstance(why, str) and why.strip():
            self.events.emit("thought", why.strip()[:200], None, inc["id"])
        full_args = args
        args = {k: v for k, v in args.items() if k != "why"} if isinstance(args, dict) else args
        self.events.emit("tool", f"{name}({_short(args, 90)})", {"args": args}, inc["id"])
        self._step_through(inc, name, args, why, epoch)

        err = T.validate_args(name, full_args)  # every call, meta tools included, is checked against its own schema
        if err:
            rules = [{"id": "SCHEMA", "ok": False, "note": f"invalid arguments: {err}"}]
            self.events.emit("policy", f"Gate BLOCK · {name}: invalid arguments: {err}",
                             {"decision": "block", "rules": rules, "rule": "SCHEMA", "reason": err, "tool": name, "args": args}, inc["id"])
            self._step(inc, n, "policy", "blocked", f"Gate BLOCK · {name}: invalid arguments",
                       {"tool": name, "args": args, "decision": "block", "rules": rules})
            return {"blocked": True, "reason": f"invalid arguments: {err}", "rules": ["SCHEMA"]}

        # ---- meta tools
        if name == "record_diagnosis":
            att["diagnosis"] = {k: args.get(k) for k in ("root_cause", "evidence", "confidence", "planned_action")}
            self._step(inc, n, "diagnose", "ok", f"Diagnosis: {_short(args.get('root_cause'), 120)}",
                       {"tools": att["tools"], "diagnosis": att["diagnosis"]})
            return {"recorded": True, "note": "Diagnosis recorded for this attempt. Now take ONE action (or escalate if the "
                                              "only fix is forbidden). The system verifies automatically after a change."}
        if name in ("escalate", "final_report") and (name == "escalate" or args.get("outcome") == "escalated"):
            if not att["diagnosis"]:
                return {"refused": True, "reason": "record_diagnosis first (root cause, evidence, confidence, planned "
                                                   "action); escalation needs a diagnosis."}
            payload = dict(args)
            if name == "final_report":
                payload = {"reason": args.get("summary") or args.get("root_cause"), "still_broken": args.get("still_broken"),
                           "next_steps_for_operator": args.get("next_steps_for_operator")}
            att["outcome"] = ("escalate", payload)
            return {"accepted": True, "note": "Handing over to the operator."}
        if name in ("verify_recovery", "final_report"):
            v = self._verify_now(inc, att, "requested by the agent")
            if v["verdict"] in ("recovered", "partial") or name == "final_report":
                att["outcome"] = ("verified", v)
            return {"verdict": v["verdict"], "why": v["why"], "checks": v["checks"]}

        # ---- read tools: run and remember for the diagnose step
        if spec is not None and spec["tier"] == T.READ:
            d = policy.decide(name, args, inc["mode"], inc, self.tools)
            result = self.tools.call(name, args) if d["decision"] == "allow" else {"blocked": True, "reason": d["reason"]}
            self.events.emit("result", f"{name} → {_short(result)}", result, inc["id"])
            att["tools"].append({"name": name, "args": args, "why": (why or "")[:200], "result_summary": _short(result, 160)})
            return result

        # ---- state-changing (or unknown/forbidden): policy -> act -> verify
        d = policy.decide(name, args, inc["mode"], inc, self.tools)
        self.events.emit("policy", f"Gate {d['decision'].upper()} · {name}: {d['reason']}",
                         {**d, "tool": name, "args": args}, inc["id"])
        pstatus = {"allow": "ok", "approve": "waiting", "block": "blocked", "shadow": "skipped"}[d["decision"]]
        self._step(inc, n, "policy", pstatus, f"Gate {d['decision'].upper()} · {name}" + (f" ({d['rule']})" if d["rule"] else ""),
                   {"tool": name, "args": args, "decision": d["decision"], "rules": d["rules"]})
        if d["decision"] == "block":
            inc["tried"].append({"attempt": n, "tool": name, "args": args, "result": f"blocked by {d['rule']}: {d['reason']}"})
            return {"blocked": True, "reason": d["reason"], "rules": [d["rule"]],
                    "note": "Pick another safe action in this attempt, or escalate if the only fix is forbidden."}
        if d["decision"] == "shadow":
            inc["proposals"].append({"tool": name, "args": args})
            self._step(inc, n, "act", "skipped", f"Shadow mode: {name} proposed, not executed", {"tool": name, "args": args, "result": None})
            return {"shadow_mode": True, "note": "Not executed (shadow mode). Call escalate with this as the recommended fix."}
        approved_by = "auto (safe action)"
        if d["decision"] == "approve":
            if not self._await_approval(inc, name, args, d["reason"], epoch):
                self._step(inc, n, "act", "skipped", f"Operator did not approve {name}", {"tool": name, "args": args, "result": None})
                inc["tried"].append({"attempt": n, "tool": name, "args": args, "result": "operator denied or did not answer"})
                return {"denied": True, "reason": "the operator denied the request or did not answer in time"}
            approved_by = "approved by operator"

        self._step(inc, n, "act", "running", f"Executing {name}", {"tool": name, "args": args, "result": None})
        result = self.tools.call(name, args)
        self.events.emit("result", f"{name} → {_short(result)}", result, inc["id"])
        ok = isinstance(result, dict) and result.get("ok") is True
        self._step(inc, n, "act", "ok" if ok else "failed", f"{name} {'succeeded' if ok else 'failed'}",
                   {"tool": name, "args": args, "result": result})
        if not ok:   # failed actions do not count (R2) and do not end the attempt
            inc["tried"].append({"attempt": n, "tool": name, "args": args, "result": f"failed: {_short(result, 200)}"})
            return result
        inc["mutations"].append({"tool": name, "service": args.get("service"), "args": args,
                                 "decision": approved_by, "result": result})
        att["action"], att["result"] = f"{name}({_short(args, 120)})", result
        inc["last_verify"] = None
        v = self._verify_now(inc, att, f"after {name}")   # code verifies every successful change, not the model
        inc["tried"].append({"attempt": n, "tool": name, "args": args, "result": "succeeded",
                             "verdict": v["verdict"], "verifier": v["why"]})
        att["outcome"] = ("verified", v)
        return {**result, "verification": {"verdict": v["verdict"], "why": v["why"]}}

    def _step_through(self, inc, name, args, why, epoch):
        """Step-through mode: show the intended call and its 'why', wait for Continue (auto-continue after 60 s)."""
        if not self.step_through:
            return
        self.pause = {"incident": inc["id"], "tool": name, "args": args, "why": why, "ts": time.time(),
                      "deadline": time.time() + S.STEP_THROUGH_TIMEOUT_S}
        self.events.emit("system", f"Step-through: paused before {name}", self.pause, inc["id"])
        while self.pause and self.step_through and epoch == self.epoch and time.time() < self.pause["deadline"]:
            time.sleep(0.3)
        self.pause = None

    def continue_step(self):
        was, self.pause = self.pause, None
        return was is not None

    def _await_approval(self, inc, name, args, reason, epoch):
        aid = f"A{len(self.approvals) + 1}"
        self.approvals[aid] = {"id": aid, "incident": inc["id"], "tool": name, "args": args, "reason": reason,
                               "status": "pending", "ts": time.time()}
        self.events.emit("approval", f"Approval needed: {name}({_short(args, 80)})", self.approvals[aid], inc["id"])
        deadline = time.time() + S.APPROVAL_TIMEOUT_S
        while time.time() < deadline and epoch == self.epoch:
            st = self.approvals[aid]["status"]
            if st != "pending":
                self.events.emit("approval", f"Operator {st}: {name}", None, inc["id"])
                return st == "approved"
            time.sleep(0.5)
        self.approvals[aid]["status"] = "expired"
        return False

    def decide_approval(self, aid, approve):
        a = self.approvals.get(aid)
        if not a or a["status"] != "pending":
            return False
        a["status"] = "approved" if approve else "denied"
        return True

    # ------------------------------------------------------------------ finishing
    def _finish(self, inc, status, rep, reason=None):
        should_notify = inc.get("status") == "investigating" and status in ("escalated", "partial")
        escalation_event_id = uuid.uuid4().hex if should_notify else None
        if should_notify:
            inc["escalation_event_id"] = escalation_event_id
        inc["status"] = status
        inc["ended"] = time.time()
        inc["escalation_reason"] = reason if status == "escalated" else None
        inc["report"] = {k: rep.get(k) for k in ("root_cause", "summary", "still_broken", "next_steps_for_operator")}
        if inc["verifications"]:
            inc["last_verify"] = inc["verifications"][-1]
        inc["final_snapshot"] = self._final_snapshot()
        inc["handoff"] = self._handoff(inc, status, rep, reason)
        inc["brief"] = report_mod.build_brief(inc, self.events.for_incident(inc["id"]))
        self.events.emit("report", f"{inc['id']} closed as {status.upper()}", {"brief": inc["brief"]}, inc["id"])
        if should_notify and self.escalation_service:
            try:
                delivery = self.escalation_service.enqueue(
                    "ticketnest",
                    inc,
                    self.events.for_incident(inc["id"]),
                    escalation_event_id,
                )
                if delivery:
                    self.events.emit(
                        "notification",
                        "Operator escalation email queued",
                        {"email_id": delivery["id"], "status": delivery["email_status"]},
                        inc["id"],
                    )
            except (sqlite3.Error, ValueError) as exc:
                log.exception("Could not queue operator escalation for incident %s", inc["id"])
                self.events.emit(
                    "system",
                    f"Operator escalation email could not be queued: {type(exc).__name__}",
                    None,
                    inc["id"],
                )
        if status != "recovered":
            self.suppressed = True
        self.watcher.acknowledge()   # what is stranded now is in the report; only NEW symptoms open a new incident
        self.busy = False

    def _handoff(self, inc, status, rep, reason):
        """Operator handoff: hypothesis, evidence, every attempt, what is still broken, suggested steps."""
        diag = next((a["diagnosis"] for a in reversed(inc["attempts"]) if a.get("diagnosis")), None) or {}
        snap = inc.get("final_snapshot") or {}
        proposed = []
        if status in ("recovered", "partial"):   # stranded orders: propose (never execute) a replay, R6 applies
            for j in (snap.get("dead_letter") or [])[:10]:
                try:
                    n = self.tools._rows("SELECT count(*) AS n FROM tickets WHERE order_id = %s", (int(j["order_id"]),))
                    has_ticket = bool(n) and int(n[0]["n"]) > 0
                except Exception:  # noqa: BLE001
                    has_ticket = True
                if not has_ticket:
                    proposed.append({"tool": "replay_dead_job", "job_id": j["job_id"], "order_id": j["order_id"],
                                     "note": "needs operator approval (R6); fix the order's data first or it fails again"})
        steps = [rep["next_steps_for_operator"]] if rep.get("next_steps_for_operator") else []
        steps += [f"Proposed (not executed, shadow mode): {p['tool']}({_short(p['args'], 100)})" for p in inc["proposals"]]
        steps += [f"Approve replay_dead_job({p['job_id']}) for order #{p['order_id']} once its data is fixed" for p in proposed]
        still = rep.get("still_broken")
        if not still and status != "recovered" and inc.get("last_verify"):
            still = inc["last_verify"]["why"]
        return {"status": status, "escalation_reason": reason,
                "root_cause_hypothesis": diag.get("root_cause") or rep.get("root_cause"),
                "evidence": diag.get("evidence") or [], "confidence": diag.get("confidence"),
                "attempts": [{"n": a["n"], "diagnosis": (a.get("diagnosis") or {}).get("root_cause"), "action": a["action"],
                              "result": _short(a["result"], 160) if a["result"] else None, "verdict": a["verdict"]}
                             for a in inc["attempts"]],
                "still_broken": still or ("nothing known" if status == "recovered" else None),
                "dead_letter": snap.get("dead_letter"), "pending_orders": snap.get("pending_ids"),
                "suggested_operator_steps": steps, "proposed_replays": proposed}

    def decide_replay(self, iid, job_id, approve):
        """Operator answers a replay the agent proposed in its handoff (R6: the click is the approval)."""
        inc = next((i for i in self.incidents if i["id"] == iid), None)
        p = next((p for p in ((inc or {}).get("handoff") or {}).get("proposed_replays", [])
                  if p["job_id"] == job_id and not p.get("status")), None)
        if p is None:
            return None
        if not approve:
            p["status"] = "dismissed"
            self.events.emit("approval", f"Operator dismissed replay of job {job_id}", None, iid)
            return {"ok": True, "status": "dismissed"}
        result = self.tools.call("replay_dead_job", {"job_id": job_id})   # re-checks for an existing ticket first
        p["status"], p["result"] = ("replayed" if result.get("ok") else "failed"), result
        inc["mutations"].append({"tool": "replay_dead_job", "service": None, "args": {"job_id": job_id},
                                 "decision": "approved by operator (after the incident)", "result": result})
        self.events.emit("approval", f"Operator approved replay of job {job_id} → {_short(result, 120)}", result, iid)
        return result

    def _final_snapshot(self):
        """Read-only facts at close time, for the report: dead-letter jobs and orders without a ticket."""
        snap = {}
        try:
            dead = [json.loads(x) for x in self.r.lrange("jobs:dead", 0, 49)]
            snap["dead_letter"] = [{"job_id": j.get("job_id"), "order_id": j.get("order_id")} for j in dead]
        except Exception as e:  # noqa: BLE001
            snap["dead_letter_error"] = str(e)[:120]
        try:
            n = self.tools._rows("SELECT count(*) AS n FROM orders WHERE ticket_status='pending'")
            ids = self.tools._rows("SELECT id FROM orders WHERE ticket_status='pending' ORDER BY id LIMIT 30")
            snap["pending_count"] = int(n[0]["n"]) if n else 0
            snap["pending_ids"] = [r["id"] for r in ids]
        except Exception as e:  # noqa: BLE001
            snap["pending_error"] = str(e)[:120]
        return snap

    # ------------------------------------------------------------------ for the API / dashboard
    def set_mode(self, mode):
        if mode in ("shadow", "approval", "autonomous"):
            self.mode = mode
            try:
                os.makedirs(S.STATE_DIR, exist_ok=True)
                with open(self._mode_path(), "w") as f:
                    json.dump({"mode": mode}, f)
            except OSError as e:
                self.events.emit("system", f"Could not save mode to state/mode.json: {e}")
            self.events.emit("system", f"Mode changed to {mode}")
            cur = self.incidents[-1] if self.incidents else None
            if cur and cur["status"] == "investigating" and cur["mode"] != mode:
                self.events.emit("system", f"Mode changed to {mode} during {cur['id']}; the running incident keeps "
                                           f"mode {cur['mode']} until it closes. New incidents use {mode}.", None, cur["id"])
            return True
        return False

    def reset(self):
        self.epoch += 1
        self.reset_ts = time.time()
        self.events.clear()
        self.incidents.clear()
        self.approvals.clear()
        self.pause = None
        self.monitor.clear()
        self.watcher.clear()
        self.tools.head_obs = None
        self.busy = False
        self.suppressed = False
        self.events.emit("system", "Agent state reset")

    def _safe(self, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            return {"error": str(e)[:100]}

    def _inc_summary(self, inc):
        if not inc:
            return None
        return {"id": inc["id"], "status": inc["status"], "trigger": inc["trigger"], "mode": inc["mode"],
                "first_failure": inc["first_failure"], "started": inc["started"], "ended": inc["ended"],
                "actions": len(inc["mutations"]), "has_brief": bool(inc["brief"]),
                "attempt": len(inc.get("attempts") or []), "max_attempts": S.HEAL_MAX_ATTEMPTS,
                "escalation_reason": inc.get("escalation_reason")}

    def incident_detail(self, inc):
        """GET /incidents/{id}: summary + brief + attempts [{n, phases, action, verdict}] + operator handoff."""
        return {**self._inc_summary(inc), "brief": inc["brief"], "handoff": inc.get("handoff"),
                "attempts": [{"n": a["n"], "phases": a["phases"], "action": a["action"], "verdict": a["verdict"],
                              "diagnosis": a["diagnosis"], "end": a.get("end")} for a in inc.get("attempts") or []]}

    def state(self):
        return {
            "mode": self.mode, "busy": self.busy, "suppressed": self.suppressed,
            "llm": S.GEMINI_MODEL if S.LLM_PROVIDER.lower() == "gemini" else S.LLM_PROVIDER,
            "llm_provider": S.LLM_PROVIDER.lower(),
            "llm_ok": self.llm_ok, "llm_error": self.llm_error, "code_hash": self.code_hash,
            "incident": self._inc_summary(self.incidents[-1] if self.incidents else None),
            "canary": self.monitor.recent(20),
            "consecutive_failures": self.monitor.consecutive_failures(),
            "containers": self._safe(self.infra.status),
            "queue": self._safe(lambda: {"depth": self.r.llen("jobs"), "dead_letter": self.r.llen("jobs:dead")}),
            "orders": self._safe(lambda: self.tools._rows(
                "SELECT ticket_status, count(*) AS n FROM orders GROUP BY ticket_status")),
            "approvals": [a for a in self.approvals.values() if a["status"] == "pending"],
            "approval_timeout_s": S.APPROVAL_TIMEOUT_S, "heal_max_attempts": S.HEAL_MAX_ATTEMPTS,
            "step_through": self.step_through, "pause": self.pause,
            "policy_rules": policy.rules_text(), "guardrails": guardrails.snapshot(),
            "watcher": {"symptom": self.watcher.symptom(), "error": self.watcher.last_error},
        }

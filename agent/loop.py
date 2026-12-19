"""The healer: watches the canary, opens an incident, runs the investigate -> act -> verify loop.

The LLM does the reasoning and picks tools. Everything that matters for safety is OUTSIDE the LLM:
  * policy.decide()  gates every state-changing call
  * verify.run()     alone decides whether the service has recovered
  * final status     is derived from the verifier, not from what the LLM claims
"""
import json
import threading
import time

import incident as report_mod
import policy
import prompts
import settings as S
import tools as T
import verify
from events import EventLog
from tools import Toolbox


def _short(obj, n=170):
    s = json.dumps(obj, default=str)
    return s if len(s) <= n else s[: n - 1] + "…"


class Healer:
    def __init__(self, infra, redis_client, llm, events: EventLog, monitor, canary):
        self.infra, self.r, self.llm, self.events = infra, redis_client, llm, events
        self.monitor, self.canary = monitor, canary
        self.tools = Toolbox(infra, redis_client, monitor)
        self.mode = S.AGENT_MODE
        self.busy = False
        self.suppressed = False   # after an unresolved incident, wait for a healthy canary before opening another
        self.incidents = []
        self.approvals = {}
        self.epoch = 0
        self.reset_ts = 0.0
        self._n = 0
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ lifecycle
    def start(self):
        self.monitor.start()
        threading.Thread(target=self._supervise, daemon=True).start()
        self.events.emit("system", f"Healer online (mode={self.mode}, llm={S.LLM_PROVIDER})")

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
                self.start_incident("canary failing: %s" % self._last_error())

    def _last_error(self):
        r = self.monitor.recent(1)
        return (r[0]["error"] if r else "unknown") or "unknown"

    def start_incident(self, trigger):
        with self._lock:
            if self.busy:
                return None
            self.busy = True
            self._n += 1
            now = time.time()
            inc = {"id": f"INC-{self._n:03d}", "status": "investigating", "mode": self.mode, "trigger": trigger,
                   "first_failure": self.monitor.first_failure_ts() or now, "started": now, "ended": None,
                   "mutations": [], "proposals": [], "verifications": [], "last_verify": None, "report": None, "brief": None}
            self.incidents.append(inc)
        self.tools.log_since_ts = max(inc["first_failure"] - 30, self.reset_ts)
        self.events.emit("incident", f"{inc['id']} opened: {trigger}", None, inc["id"])
        threading.Thread(target=self._run, args=(inc, self.epoch), daemon=True).start()
        return inc["id"]

    # ------------------------------------------------------------------ the agent loop
    def _run(self, inc, epoch):
        system = prompts.SYSTEM.format(mode=self.mode)
        specs = T.llm_tool_specs()
        messages = [{"role": "user", "content": prompts.KICKOFF.format(iid=inc["id"], trigger=inc["trigger"])}]
        nudges = 0
        try:
            for _ in range(S.MAX_STEPS):
                if epoch != self.epoch:
                    return
                try:
                    resp = self.llm.chat(system, messages, specs)
                except Exception as e:  # noqa: BLE001
                    self.events.emit("system", f"LLM error: {str(e)[:200]}", None, inc["id"])
                    self._finish(inc, "escalated", {"root_cause": "unknown (agent could not reach its LLM)",
                                                    "summary": f"The LLM ({S.GEMINI_MODEL}) was unreachable, so the agent "
                                                               f"could not investigate. Reason: {str(e)[:300]}",
                                                    "next_steps_for_operator": "Check GEMINI_API_KEY / GEMINI_MODEL in .env, "
                                                                               "network access and your Google AI Studio quota, "
                                                                               "then press Re-investigate."})
                    return
                if resp["text"]:
                    self.events.emit("thought", resp["text"], None, inc["id"])
                messages.append({"role": "assistant", "content": resp["text"], "tool_calls": resp["tool_calls"]})
                if not resp["tool_calls"]:
                    nudges += 1
                    if nudges > 2:
                        break
                    messages.append({"role": "user", "content": prompts.NUDGE})
                    continue
                for tc in resp["tool_calls"]:
                    result = self._dispatch(inc, tc, epoch)
                    messages.append({"role": "tool", "tool_call_id": tc["id"], "name": tc["name"],
                                     "content": json.dumps(result, default=str)[:8000]})
                    if inc["status"] != "investigating":
                        return
            if epoch == self.epoch and inc["status"] == "investigating":
                self._finish(inc, "escalated", {"root_cause": "not determined within the step budget",
                                                "summary": "The agent ran out of steps without a verified fix.",
                                                "next_steps_for_operator": "Review the timeline and take over."})
        except Exception as e:  # noqa: BLE001
            self.events.emit("system", f"agent crashed: {type(e).__name__}: {e}", None, inc["id"])
            if inc["status"] == "investigating":
                self._finish(inc, "escalated", {"root_cause": "agent error", "summary": str(e)[:300]})

    # ------------------------------------------------------------------ one tool call
    def _dispatch(self, inc, tc, epoch):
        name, args = tc["name"], tc.get("args") or {}
        spec = T.SPEC_BY_NAME.get(name)
        self.events.emit("tool", f"{name}({_short(args, 90)})", {"args": args}, inc["id"])

        if name == "verify_recovery":
            self.events.emit("verify", "Independent verification started (robot customer over a time window)…", None, inc["id"])
            v = verify.run(self.tools, self.canary)
            inc["verifications"].append(v)
            inc["last_verify"] = v
            self.events.emit("verify", f"Verifier says {v['verdict'].upper()}: {v['why']}", v, inc["id"])
            return v
        if name == "final_report":
            return self._final_report(inc, args)

        d = policy.decide(name, args, self.mode, inc, self.tools)
        if spec is None or spec["tier"] != T.READ:
            self.events.emit("policy", f"Gate {d['decision'].upper()} · {name}: {d['reason']}",
                             {**d, "tool": name, "args": args}, inc["id"])
        if d["decision"] == "block":
            return {"blocked": True, "reason": d["reason"], "rules": d["rules"]}
        if d["decision"] == "shadow":
            inc["proposals"].append({"tool": name, "args": args})
            return {"shadow_mode": True, "note": "Not executed. Put this in your final_report as the recommended fix."}
        approved_by = "auto (safe action)"
        if d["decision"] == "approve":
            if not self._await_approval(inc, name, args, d["reason"], epoch):
                return {"denied": True, "reason": "the operator denied the request or did not answer in time"}
            approved_by = "approved by operator"

        result = self.tools.call(name, args)
        self.events.emit("result", f"{name} → {_short(result)}", result, inc["id"])
        if spec and spec["tier"] != T.READ:
            inc["mutations"].append({"tool": name, "service": args.get("service"), "args": args,
                                     "decision": approved_by, "result": result})
            inc["last_verify"] = None  # any change invalidates earlier verification
        return result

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
    def _final_report(self, inc, args):
        claimed = args.get("outcome")
        v = inc["last_verify"]
        truth = {"recovered": "recovered", "partial": "partial"}.get(v["verdict"] if v else None, "escalated")
        if claimed == "recovered" and truth != "recovered":
            self.events.emit("verify", f"Agent claimed 'recovered' but the verifier does not agree → report set to '{truth}'.",
                             None, inc["id"])
        if inc["proposals"] and not args.get("next_steps_for_operator"):
            args["next_steps_for_operator"] = "Proposed (not executed, shadow mode): " + _short(inc["proposals"], 300)
        self._finish(inc, truth, args)
        return {"accepted": True, "final_status": truth}

    def _finish(self, inc, status, rep):
        inc["status"] = status
        inc["ended"] = time.time()
        inc["report"] = {k: rep.get(k) for k in ("root_cause", "summary", "still_broken", "next_steps_for_operator")}
        if inc["verifications"]:
            inc["last_verify"] = inc["verifications"][-1]
        inc["brief"] = report_mod.build_brief(inc, self.events.for_incident(inc["id"]))
        self.events.emit("report", f"{inc['id']} closed as {status.upper()}", {"brief": inc["brief"]}, inc["id"])
        if status != "recovered":
            self.suppressed = True
        self.busy = False

    # ------------------------------------------------------------------ for the API / dashboard
    def set_mode(self, mode):
        if mode in ("shadow", "approval", "autonomous"):
            self.mode = mode
            self.events.emit("system", f"Mode changed to {mode}")
            return True
        return False

    def reset(self):
        self.epoch += 1
        self.reset_ts = time.time()
        self.events.clear()
        self.incidents.clear()
        self.approvals.clear()
        self.monitor.clear()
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
                "actions": len(inc["mutations"]), "has_brief": bool(inc["brief"])}

    def state(self):
        return {
            "mode": self.mode, "busy": self.busy, "suppressed": self.suppressed,
            "llm": S.GEMINI_MODEL if S.LLM_PROVIDER.lower() == "gemini" else S.LLM_PROVIDER,
            "incident": self._inc_summary(self.incidents[-1] if self.incidents else None),
            "canary": self.monitor.recent(20),
            "consecutive_failures": self.monitor.consecutive_failures(),
            "containers": self._safe(self.infra.status),
            "queue": self._safe(lambda: {"depth": self.r.llen("jobs"), "dead_letter": self.r.llen("jobs:dead")}),
            "orders": self._safe(lambda: self.tools._rows(
                "SELECT ticket_status, count(*) AS n FROM orders GROUP BY ticket_status")),
            "approvals": [a for a in self.approvals.values() if a["status"] == "pending"],
            "policy_rules": policy.RULES,
        }

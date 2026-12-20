"""The safety gate. Plain, readable rules in code, NOT instructions inside a prompt.

Every state-changing tool call goes through decide() before anything runs.
(You can swap this for a Z3 solver later; the interface stays the same.)
"""
import deploys
import guardrails
import settings as S
import tools as T

RULES = {
    "R0": "Diagnosis first: no state-changing action until record_diagnosis exists for the current attempt.",
    "R1": "The agent may only touch the app services: shop, worker, provider (never db, redis, agent, chaos).",
    "R2": f"At most {S.MAX_ACTIONS} successful state-changing actions per incident (action budget); after that a human takes over.",
    "R3": "A service may be restarted at most 2 times per incident (no restart loops).",
    "R4": "Only the job at the head of the queue may be quarantined, and only once it is proven stuck.",
    "R5": "A config rollback must target an existing integer version that is neither live nor the version live when the incident started.",
    "R6": "Replaying a dead job needs operator approval, and only if its order still has no ticket (no duplicates).",
    "R7": "No database writes or privileged DB changes, ever. Escalate to an operator.",
    "R8": "Mode: shadow = propose only; approval = every change needs a human click; autonomous = safe actions run, risky ones need approval.",
}
ORDER = ["SCHEMA", "R7", "R0", "R1", "R2", "R3", "R4", "R5", "R6", "R8"]   # first failing rule decides


def rules_text():
    """RULES with the operator-tuned limits filled in (guardrails.py)."""
    out = dict(RULES)
    out["R2"] = (f"At most {guardrails.max_actions()} successful state-changing actions per incident "
                 "(action budget); after that a human takes over.")
    out["R3"] = f"A service may be restarted at most {guardrails.max_restarts()} times per incident (no restart loops)."
    return out


def _r(rid, ok, note):
    if not ok and rid in guardrails.disabled():   # switched off by an operator (locked rules never are)
        return {"id": rid, "ok": True, "note": f"OFF (disabled by operator); would have blocked: {note}"}
    return {"id": rid, "ok": bool(ok), "note": note}


def _result(decision, rules, rule=None, reason=None):
    """decision: allow | approve | block | shadow. rules: the full list [{id, ok, note}] for the UI."""
    rules = sorted(rules, key=lambda r: ORDER.index(r["id"]) if r["id"] in ORDER else 99)
    failed = next((r for r in rules if not r["ok"]), None)
    if failed:
        return {"decision": "block", "rules": rules, "rule": failed["id"], "reason": failed["note"]}
    return {"decision": decision, "rules": rules, "rule": rule, "reason": reason}


def decide(name, args, mode, inc, toolbox, allowed_services=None, validate_services=None):
    """Evaluate every rule for this call. The first failing rule (in ORDER) blocks; otherwise mode decides."""
    service_scope = T.SERVICES if allowed_services is None else list(allowed_services)
    spec = T.SPEC_BY_NAME.get(name)
    if spec is None:
        return _result("block", [_r("R7", False, f"'{name}' is not a tool the agent has.")])
    err = T.validate_args(name, args, services=validate_services)
    schema = _r("SCHEMA", not err, f"invalid arguments: {err}" if err else "arguments match the tool's schema")
    if err:   # nothing else can be evaluated safely on malformed arguments
        return _result("block", [schema])
    tier = spec["tier"]
    if tier in (T.READ, T.META):
        return _result("allow", [schema], reason="read-only")

    args = args or {}
    rules = [schema]
    rules.append(_r("R7", tier != T.FORBIDDEN, "Database writes / privileged changes are forbidden for the agent. "
                                               "Escalate to an operator." if tier == T.FORBIDDEN else "not a database write"))
    diag = (inc.get("current_attempt") or {}).get("diagnosis")
    rules.append(_r("R0", diag, "diagnosis recorded for this attempt" if diag else
                    "no diagnosis yet: call record_diagnosis (root cause, evidence, confidence, planned action) first."))
    svc = args.get("service")
    rules.append(_r("R1", svc is None or svc in service_scope,
                    f"service '{svc}' is outside the agent's scope." if svc is not None and svc not in service_scope
                    else "target is an app service"))
    used = len(inc.get("mutations", []))
    budget = guardrails.max_actions()
    rules.append(_r("R2", used < budget,
                    f"{used}/{budget} successful actions used" if used < budget else
                    f"action budget of {budget} used up. Escalate with your findings."))

    if name == "restart_service":
        n = sum(1 for m in inc.get("mutations", []) if m["tool"] == "restart_service" and m["service"] == svc)
        limit = guardrails.max_restarts()
        rules.append(_r("R3", n < limit, f"{svc} restarted {n} time(s) in this incident" if n < limit else
                        f"{svc} was already restarted {n} times in this incident; restarting again will not help."))
    else:
        rules.append(_r("R3", True, "n/a (not a restart)"))

    if name == "quarantine_head_job":
        job, age, restarts, stuck = toolbox.head_stuck()
        if not job:
            r4 = _r("R4", False, "the queue is empty; there is no head job to quarantine.")
        elif job["job_id"] != args.get("job_id"):
            r4 = _r("R4", False, f"that job is not at the head of the queue (current head: job {job['job_id']}, "
                                 f"at the head for {age:.0f}s).")
        elif not stuck:
            r4 = _r("R4", False, f"head job {job['job_id']} has been at the head for only {age:.0f}s and the worker "
                                 f"has not restarted since; it is not proven stuck (needs >= {S.STUCK_HEAD_S:.0f}s "
                                 f"or a worker restart). Inspect the queue again later.")
        else:
            r4 = _r("R4", True, f"head job {job['job_id']} stuck for {age:.0f}s"
                                + (f", worker restarted {restarts}x" if restarts else ""))
        rules.append(r4)
    else:
        rules.append(_r("R4", True, "n/a (not a quarantine)"))

    if name == "rollback_config":
        v = args.get("to_version")
        live = deploys.current(S.CONFIG_DIR, "worker")["version"]
        at_start = (inc.get("live_versions_at_start") or {}).get("worker")
        if type(v) is not int:
            r5 = _r("R5", False, f"to_version must be an integer version number, got {v!r}.")
        elif v not in deploys.version_numbers(S.CONFIG_DIR, "worker") or v == live:
            r5 = _r("R5", False, f"version {v} does not exist or is already live (live = v{live}).")
        elif v == at_start:
            r5 = _r("R5", False, f"v{v} was the live version when this incident started; rolling back to it "
                                 f"would restore the broken state.")
        else:
            r5 = _r("R5", True, f"v{v} exists, is not live (v{live}) and was not live at incident start")
        rules.append(r5)
    else:
        rules.append(_r("R5", True, "n/a (not a rollback)"))

    if name == "replay_dead_job":
        job_id = args.get("job_id")
        q = toolbox.queue_inspect()
        order_id = next((j["order_id"] for j in q["dead_letter"] if j["job_id"] == job_id), None)
        if order_id is None:
            r6 = _r("R6", False, "job not found in dead-letter queue.")
        else:
            res = toolbox.db_query(f"SELECT count(*) AS n FROM tickets WHERE order_id = {int(order_id)}")
            dup = bool(res.get("rows")) and int(res["rows"][0]["n"]) > 0
            r6 = _r("R6", not dup, f"order {order_id} already has a ticket; replaying would create a duplicate." if dup
                    else f"order {order_id} has no ticket yet; replay needs an operator's approval")
        rules.append(r6)
    else:
        rules.append(_r("R6", True, "n/a (not a replay)"))

    # ---- R8: mode decides who pulls the trigger (only reached when every rule above passed)
    if mode == "shadow":
        rules.append(_r("R8", True, "shadow mode: proposal recorded, nothing executed."))
        return _result("shadow", rules, "R8", "shadow mode: proposal recorded, nothing executed.")
    if mode == "approval":
        rules.append(_r("R8", True, "approval mode: an operator must approve every change."))
        return _result("approve", rules, "R8", "approval mode: an operator must approve every change.")
    if name == "replay_dead_job" or tier == T.APPROVAL:
        rules.append(_r("R8", True, "autonomous mode, but this action needs an operator's approval"))
        return _result("approve", rules, "R6", "replay needs an operator's approval.")
    rules.append(_r("R8", True, "autonomous mode: safe, reversible action runs immediately"))
    return _result("allow", rules, None, "safe, reversible action within scope.")

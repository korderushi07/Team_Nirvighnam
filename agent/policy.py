"""The safety gate. Plain, readable rules in code, NOT instructions inside a prompt.

Every state-changing tool call goes through decide() before anything runs.
(You can swap this for a Z3 solver later; the interface stays the same.)
"""
import deploys
import settings as S
import tools as T

RULES = {
    "R1": "The agent may only touch the app services: shop, worker, provider (never db, redis, agent, chaos).",
    "R2": f"At most {S.MAX_ACTIONS} state-changing actions per incident (action budget); after that it must hand over to a human.",
    "R3": "A service may be restarted at most 2 times per incident (no restart loops).",
    "R4": "Only the job currently blocking the head of the queue may be quarantined.",
    "R5": "A config rollback must target an existing version that is not the live one.",
    "R6": "Replaying a dead job needs operator approval, and only if its order still has no ticket (no duplicates).",
    "R7": "No database writes or privileged DB changes, ever. Escalate to an operator.",
    "R8": "Mode: shadow = propose only; approval = every change needs a human click; autonomous = safe actions run, risky ones need approval.",
}


def _d(decision, rules, reason):
    return {"decision": decision, "rules": rules, "reason": reason}


def decide(name, args, mode, inc, toolbox):
    spec = T.SPEC_BY_NAME.get(name)
    if spec is None:
        return _d("block", ["R7"], f"'{name}' is not a tool the agent has.")
    tier = spec["tier"]
    if tier == T.FORBIDDEN:
        return _d("block", ["R7"], "Database writes / privileged changes are forbidden for the agent. Escalate to an operator.")
    if tier in (T.READ, T.META):
        return _d("allow", [], "read-only")

    # ---- state-changing tools from here on
    svc = (args or {}).get("service")
    if svc is not None and svc not in T.SERVICES:
        return _d("block", ["R1"], f"service '{svc}' is outside the agent's scope.")
    if len(inc["mutations"]) >= S.MAX_ACTIONS:
        return _d("block", ["R2"], f"action budget of {S.MAX_ACTIONS} used up. Escalate with your findings.")
    if name == "restart_service":
        n = sum(1 for m in inc["mutations"] if m["tool"] == "restart_service" and m["service"] == svc)
        if n >= 2:
            return _d("block", ["R3"], f"{svc} was already restarted {n} times in this incident; restarting again will not help.")
    if name == "quarantine_head_job":
        job, _ = toolbox.queue_head()
        if not job or job["job_id"] != (args or {}).get("job_id"):
            return _d("block", ["R4"], "that job is not at the head of the queue.")
    if name == "rollback_config":
        v = (args or {}).get("to_version")
        live = deploys.current(S.CONFIG_DIR, "worker")["version"]
        if v not in deploys.version_numbers(S.CONFIG_DIR, "worker") or v == live:
            return _d("block", ["R5"], f"version {v} does not exist or is already live (live = v{live}).")
    if name == "replay_dead_job":
        job_id = (args or {}).get("job_id")
        q = toolbox.queue_inspect()
        order_id = next((j["order_id"] for j in q["dead_letter"] if j["job_id"] == job_id), None)
        if order_id is None:
            return _d("block", ["R6"], "job not found in dead-letter queue.")
        res = toolbox.db_query(f"SELECT count(*) AS n FROM tickets WHERE order_id = {int(order_id)}")
        if res.get("rows") and int(res["rows"][0]["n"]) > 0:
            return _d("block", ["R6"], f"order {order_id} already has a ticket; replaying would create a duplicate.")
        return _d("approve", ["R6"], "replay needs an operator's approval.")

    # ---- mode decides who pulls the trigger
    if mode == "shadow":
        return _d("shadow", ["R8"], "shadow mode: proposal recorded, nothing executed.")
    if mode == "approval":
        return _d("approve", ["R8"], "approval mode: an operator must approve every change.")
    if tier == T.APPROVAL:
        return _d("approve", ["R6"], "this action needs an operator's approval.")
    return _d("allow", [], "safe, reversible action within scope.")

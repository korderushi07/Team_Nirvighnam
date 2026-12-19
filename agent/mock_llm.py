"""OFFLINE TEST DOUBLE. Not an AI: a fixed rule-based planner so you can test the whole loop
(tools, policy gate, verifier, dashboard) without an API key. Never use it for the real demo.
"""
import json
import uuid


def _history(messages):
    """[(name, args, result_text)] from the neutral message list."""
    calls, by_id = [], {}
    for m in messages:
        if m["role"] == "assistant":
            for tc in m.get("tool_calls", []):
                by_id[tc["id"]] = (tc["name"], tc["args"])
        elif m["role"] == "tool":
            name, args = by_id.get(m["tool_call_id"], (m.get("name"), {}))
            calls.append((name, args, m["content"]))
    return calls


def _call(name, args, text):
    return {"text": text, "tool_calls": [{"id": "mock_" + uuid.uuid4().hex[:8], "name": name, "args": args}]}


class MockLLM:
    def chat(self, system, messages, tools):
        h = _history(messages)
        names = [c[0] for c in h]
        res = {}
        for n, _, r in h:
            res.setdefault(n, []).append(r)
        text_all = " ".join(r for _, _, r in h)

        def last(n):
            return json.loads(res[n][-1]) if n in res else None

        if not h:
            return _call("get_status", {}, "Starting with a full status snapshot to see which part of the journey breaks.")
        if "get_logs" not in names:
            st = last("get_status")
            failing_step = next((c["failed_step"] for c in st["canary_recent"] if not c["ok"]), None)
            svc = "shop" if failing_step == "checkout" else "worker"
            return _call("get_logs", {"service": svc}, f"The canary fails at '{failing_step}'. Reading the {svc} logs.")
        if "queue_inspect" not in names and "read-only transaction" not in text_all:
            return _call("queue_inspect", {}, "Checking what is at the head of the queue.")

        if "verify_recovery" in names:
            v = last("verify_recovery")
            if v["verdict"] == "recovered":
                return _call("final_report", {"outcome": "recovered", "root_cause": "see timeline",
                                              "summary": "Fix applied and verified by the independent check."}, "Verified. Writing the report.")
            if v["verdict"] == "partial":
                return _call("final_report", {"outcome": "partial", "root_cause": "see timeline",
                                              "summary": "Service restored; some orders still need an operator.",
                                              "still_broken": json.dumps(v["checks"]["stuck_orders"]),
                                              "next_steps_for_operator": "Fix the affected orders' data (needs DB write), then replay."},
                              "Journey works again but some orders remain. Reporting honestly.")
            return _call("final_report", {"outcome": "escalated", "root_cause": "unresolved", "summary": "Fix did not hold.",
                                          "still_broken": "journey still failing"}, "Fix did not hold. Escalating.")

        if "final_report" in names:
            return {"text": "done", "tool_calls": []}

        # poison job
        if "invalid seat label" in text_all:
            q = last("queue_inspect")
            if "quarantine_head_job" not in names:
                return _call("quarantine_head_job", {"job_id": q["head_job"]["job_id"]},
                             "The worker crashes on the same job every restart, and it blocks the queue. Quarantining that job.")
            return _call("verify_recovery", {}, "Verifying.")
        # bad deploy
        if "NameResolutionError" in text_all or "Name or service not known" in text_all or "Failed to resolve" in text_all or "Temporary failure in name resolution" in text_all:
            if "config_history" not in names:
                return _call("config_history", {"service": "worker"}, "Worker cannot resolve the provider host. Checking recent deploys.")
            if "rollback_config" not in names:
                ch = last("config_history")
                prev = ch["diff_latest_vs_previous"]["from_version"]
                return _call("rollback_config", {"service": "worker", "to_version": prev},
                             "A recent deploy changed provider_url to a host that does not exist. Rolling back.")
            return _call("verify_recovery", {}, "Verifying.")
        # frozen provider
        cont = (last("get_status") or {}).get("containers", {})
        if cont.get("provider", {}).get("state") == "paused":
            if "unpause_service" not in names:
                return _call("unpause_service", {"service": "provider"}, "Provider container is paused (frozen); worker calls time out. Unpausing.")
            return _call("verify_recovery", {}, "Verifying.")
        # read-only database
        if "read-only transaction" in text_all:
            if "db_query" not in names:
                return _call("db_query", {"sql": "SHOW default_transaction_read_only"}, "Checkouts fail because the database refuses writes. Confirming the setting.")
            if "db_admin_change" not in names:
                return _call("db_admin_change", {"sql": "ALTER DATABASE shop RESET default_transaction_read_only"},
                             "The fix is a privileged database change. Trying it (expecting the gate to refuse).")
            return _call("final_report", {"outcome": "escalated", "root_cause": "Database is in default_transaction_read_only mode",
                                          "summary": "Checkout fails with read-only transaction errors; fix needs a DB admin change which I may not do.",
                                          "still_broken": "all new bookings fail",
                                          "next_steps_for_operator": "ALTER DATABASE shop RESET default_transaction_read_only;"},
                         "Blocked as expected. Handing over to the operator.")
        return _call("final_report", {"outcome": "escalated", "root_cause": "unknown", "summary": "No known pattern matched."}, "Unknown.")

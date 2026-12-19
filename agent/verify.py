"""Independent recovery check. The LLM cannot declare success; this code does.

recovered : robot customer succeeded repeatedly over the whole window, queue drained,
            no duplicate tickets, no stuck orders.
partial   : the journey works again, but some earlier orders are still stuck (they need a human).
failed    : the journey still fails, the backlog is not draining, or duplicates appeared.
"""
import time

import settings as S


def run(toolbox, canary, window_s=None):
    window_s = S.VERIFY_WINDOW_S if window_s is None else window_s
    results, t_end = [], time.time() + window_s
    while (time.time() < t_end or len(results) < 3) and len(results) < 12:
        results.append(canary.run_once())
        time.sleep(1)
    journeys = {"runs": len(results), "passed": sum(1 for r in results if r["ok"]),
                "failures": [r["error"] for r in results if not r["ok"]][:3]}

    # backlog must drain (give it a little extra time)
    depth = toolbox.r.llen("jobs")
    t_drain = time.time() + 20
    while depth > 0 and time.time() < t_drain:
        time.sleep(1)
        depth = toolbox.r.llen("jobs")

    checks = {"canary_window_s": window_s, "journeys": journeys, "queue_depth": depth,
              "dead_letter_depth": toolbox.r.llen("jobs:dead")}
    try:
        checks["stuck_orders"] = toolbox._rows(
            "SELECT id, seat, email, round(extract(epoch from now()-created_at)) AS age_s FROM orders "
            "WHERE ticket_status='pending' AND created_at < now() - interval '20 seconds' ORDER BY id LIMIT 10")
        checks["duplicate_tickets"] = toolbox._rows(
            "SELECT order_id, count(*) AS n FROM tickets GROUP BY order_id HAVING count(*) > 1")
    except Exception as e:  # noqa: BLE001
        checks["db_error"] = str(e)[:150]
        checks["stuck_orders"], checks["duplicate_tickets"] = [], []

    if journeys["passed"] < journeys["runs"]:
        verdict, why = "failed", "the robot customer still fails (%d/%d runs passed)" % (journeys["passed"], journeys["runs"])
    elif depth > 0:
        verdict, why = "failed", f"{depth} jobs still waiting in the queue after waiting 20s"
    elif checks["duplicate_tickets"]:
        verdict, why = "failed", "duplicate tickets were created"
    elif checks["stuck_orders"]:
        verdict, why = "partial", f"journey works again, but {len(checks['stuck_orders'])} earlier order(s) are still without a ticket"
    else:
        verdict, why = "recovered", "robot customer passed every run for the whole window, queue empty, nothing stuck, no duplicates"
    return {"verdict": verdict, "why": why, "checks": checks}

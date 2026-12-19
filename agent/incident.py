"""Builds the human-readable incident report from the structured record + event timeline."""
import os
from datetime import datetime
from zoneinfo import ZoneInfo

TZ = ZoneInfo(os.environ.get("DISPLAY_TZ", "Asia/Kolkata"))


def _t(ts):
    return datetime.fromtimestamp(ts, TZ).strftime("%H:%M:%S")


STATUS_TEXT = {
    "recovered": "✅ RECOVERED (verified)",
    "partial": "🟠 SERVICE RESTORED, OPERATOR ACTION STILL NEEDED",
    "escalated": "🔴 ESCALATED TO OPERATOR",
}


def build_brief(inc, events):
    rep = inc.get("report") or {}
    lines = [f"## Incident {inc['id']}: {STATUS_TEXT.get(inc['status'], inc['status'])}", ""]
    if inc.get("ended"):
        lines.append(f"- Detected: {_t(inc['first_failure'])}  |  Closed: {_t(inc['ended'])}  |  "
                     f"Time to resolution: {round(inc['ended'] - inc['first_failure'])}s")
    lines.append(f"- Trigger: {inc['trigger']}")
    lines.append(f"- Mode: {inc['mode']}")
    lines += ["", "### Root cause", rep.get("root_cause", "-"), "", "### What happened", rep.get("summary", "-"), ""]
    lines.append("### Actions taken")
    if inc["mutations"]:
        for m in inc["mutations"]:
            lines.append(f"- `{m['tool']}({m['args']})`  -> {m['decision']}")
    else:
        lines.append("- none (nothing was changed)")
    v = inc.get("last_verify")
    lines += ["", "### Independent verification"]
    if v:
        lines.append(f"- Verdict: **{v['verdict']}**: {v['why']}")
        j = v["checks"]["journeys"]
        lines.append(f"- Robot customer: {j['passed']}/{j['runs']} runs passed over {v['checks']['canary_window_s']:.0f}s window; "
                     f"queue depth {v['checks']['queue_depth']}; duplicate tickets {len(v['checks']['duplicate_tickets'])}")
    else:
        lines.append("- Not run (no fix was applied).")
    stuck = (v or {}).get("checks", {}).get("stuck_orders") if v else None
    still = rep.get("still_broken") or "Nothing known."
    if stuck:
        still += "\n\nOrders without a ticket (from the verifier): " + "; ".join(
            f"order #{o['id']} (seat {o['seat']!r}, {o['email']})" for o in stuck)
    lines += ["", "### Still broken", still, "",
              "### What the operator must do", rep.get("next_steps_for_operator") or "No action needed.", ""]
    notes = [e["title"] for e in events if e["type"] == "policy" and e["detail"] and e["detail"].get("decision") in ("block",)]
    if notes:
        lines += ["### Blocked by the safety gate"] + [f"- {n}" for n in notes] + [""]
    lines.append("### Timeline")
    for e in events:
        if e["type"] in ("incident", "thought", "tool", "policy", "approval", "verify", "report"):
            lines.append(f"- {_t(e['ts'])}  [{e['type']}] {e['title']}")
    return "\n".join(lines)

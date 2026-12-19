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
    attempts = inc.get("attempts") or []
    if attempts:
        lines += ["", "### Healing attempts (diagnose -> policy -> act -> verify)"]
        for a in attempts:
            d = a.get("diagnosis") or {}
            conf = f", confidence {d['confidence']}" if d.get("confidence") is not None else ""
            lines.append(f"- Attempt {a['n']}: diagnosis: {d.get('root_cause') or 'none recorded'}{conf} · action: "
                         f"{a.get('action') or 'none'} · verdict: **{a.get('verdict') or '-'}**"
                         + (f" ({a['end']})" if a.get("end") else ""))
    if inc.get("escalation_reason"):
        lines.append(f"- Escalation reason: {inc['escalation_reason']}")
    v = inc.get("last_verify")
    lines += ["", "### Independent verification"]
    if v:
        lines.append(f"- Verdict: **{v['verdict']}**: {v['why']}")
        j = v["checks"]["journeys"]
        lines.append(f"- Robot customer: {j['passed']}/{j['runs']} runs passed over {v['checks']['canary_window_s']:.0f}s window; "
                     f"queue depth {v['checks']['queue_depth']}; duplicate tickets {len(v['checks']['duplicate_tickets'])}")
    elif inc["mutations"]:
        lines.append(f"- Not run ({len(inc['mutations'])} actions were applied, outcome unverified).")
    else:
        lines.append("- Not run (no fix was applied).")
    stuck = (v or {}).get("checks", {}).get("stuck_orders") if v else None
    still = rep.get("still_broken") or "Nothing known."
    if stuck:
        still += "\n\nOrders without a ticket (from the verifier): " + "; ".join(
            f"order #{o['id']} (seat {o['seat']!r}, {o['email']})" for o in stuck)
    lines += ["", "### Still broken", still, "",
              "### What the operator must do", rep.get("next_steps_for_operator") or "No action needed.", ""]
    handoff = inc.get("handoff") or {}
    if handoff.get("suggested_operator_steps"):
        lines += ["### Suggested operator steps"] + [f"- {x}" for x in handoff["suggested_operator_steps"]] + [""]
    if handoff.get("evidence"):
        lines += ["### Evidence (from the diagnosis)"] + [f"- {x}" for x in handoff["evidence"][:10]] + [""]
    snap = inc.get("final_snapshot") or {}
    lines.append("### Final snapshot (read-only, at close)")
    if "dead_letter" in snap:
        dl = snap["dead_letter"]
        lines.append(f"- Dead-letter jobs: {len(dl)}" + (": " + ", ".join(
            f"job {j['job_id']} (order #{j['order_id']})" for j in dl) if dl else ""))
    else:
        lines.append(f"- Dead-letter jobs: unknown ({snap.get('dead_letter_error', 'not read')})")
    if "pending_count" in snap:
        ids = snap["pending_ids"]
        more = " …" if snap["pending_count"] > len(ids) else ""
        lines.append(f"- Orders without a ticket: {snap['pending_count']}" +
                     (": " + ", ".join(f"#{i}" for i in ids) + more if ids else "") +
                     " (may include orders still being processed)")
    else:
        lines.append(f"- Orders without a ticket: unknown ({snap.get('pending_error', 'not read')})")
    lines.append("")
    notes = [e["title"] for e in events if e["type"] == "policy" and e["detail"] and e["detail"].get("decision") in ("block",)]
    if notes:
        lines += ["### Blocked by the safety gate"] + [f"- {n}" for n in notes] + [""]
    lines.append("### Timeline")
    for e in events:
        if e["type"] in ("incident", "thought", "tool", "policy", "approval", "verify", "report"):
            lines.append(f"- {_t(e['ts'])}  [{e['type']}] {e['title']}")
    return "\n".join(lines)

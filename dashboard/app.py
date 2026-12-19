"""Self-Healing Control Room (Streamlit). Talks to the agent API and the chaos API."""
import os
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import requests
import streamlit as st

AGENT = os.environ.get("AGENT_URL", "http://agent:8100")
CHAOS = os.environ.get("CHAOS_URL", "http://chaos:8200")
SHOP_PUBLIC = os.environ.get("SHOP_PUBLIC_URL", "http://localhost:8000")
TZ = ZoneInfo(os.environ.get("DISPLAY_TZ", "Asia/Kolkata"))

st.set_page_config(page_title="Self-Healing Control Room", page_icon="🛠️", layout="wide")


def call(method, base, path, **kw):
    try:
        r = requests.request(method, base + path, timeout=kw.pop("timeout", 4), **kw)
        return (r.ok, r.json() if r.content else {})
    except Exception as e:  # noqa: BLE001
        return (False, {"error": str(e)[:150]})


def hhmmss(ts):
    return datetime.fromtimestamp(ts, TZ).strftime("%H:%M:%S")


ICON = {"thought": "💭", "tool": "🔧", "result": "📥", "policy": "🛡️", "approval": "✋",
        "verify": "✅", "report": "📝", "incident": "🚨", "system": "⚙️"}
STATE_ICON = {"running": "🟢", "paused": "🟠 paused", "restarting": "🔴 restarting", "exited": "🔴 exited"}
STATUS_BADGE = {"investigating": "🔎 investigating", "recovered": "✅ recovered", "partial": "🟠 partial: operator needed",
                "escalated": "🔴 escalated to operator"}

# ------------------------------------------------------------------ header + controls
st.title("🛠️ Self-Healing Control Room")
ok, state0 = call("GET", AGENT, "/state")
if not ok:
    st.error(f"Cannot reach the agent API ({AGENT}). Is the `agent` container running?  {state0.get('error', '')}")
    st.stop()

c1, c2, c3, c4 = st.columns([2.2, 1, 1, 2.2])
with c1:
    modes = ["shadow", "approval", "autonomous"]
    mode = st.radio("Agent mode", modes, index=modes.index(state0["mode"]), horizontal=True,
                    help="shadow = only proposes · approval = every change needs your click · autonomous = safe actions run by themselves")
    if mode != state0["mode"]:
        call("POST", AGENT, "/mode", json={"mode": mode})
with c2:
    st.write("")
    if st.button("🔎 Re-investigate", use_container_width=True):
        call("POST", AGENT, "/investigate")
with c3:
    st.write("")
    if st.button("♻️ Reset everything", use_container_width=True, help="Heals the test service and clears orders and the agent's history"):
        call("POST", CHAOS, "/reset", timeout=60)
        call("POST", AGENT, "/reset")
        st.toast("System reset")
with c4:
    llm_ok = state0.get("llm_ok")
    llm_badge = "🟢 LLM OK" if llm_ok else ("⏳ LLM checking…" if llm_ok is None else "🔴 LLM ERROR")
    st.caption(f"LLM: `{state0['llm']}` · {llm_badge} · code `{state0.get('code_hash', '?')}`  ·  Test shop: {SHOP_PUBLIC}")
    if llm_ok is False:
        st.error(f"LLM check failed: {state0.get('llm_error')}")

if state0.get("llm_provider") == "mock":
    st.error("🧪 **MOCK LLM**: a fixed rule-based test double is driving the agent, NOT an AI model. "
             "Do not use this for the demo (set LLM_PROVIDER=gemini).")


@st.fragment(run_every=2)
def mode_badge():
    ok, s = call("GET", AGENT, "/state")
    if not ok:
        return
    inc = s.get("incident")
    line = f"Mode in force: **{s['mode'].upper()}**"
    if inc and inc["status"] == "investigating":
        line += f"  ·  running incident {inc['id']} uses: **{inc['mode'].upper()}**"
        if inc["mode"] != s["mode"]:
            line += " (the new mode applies from the next incident)"
    st.markdown(line)


mode_badge()

left, right = st.columns([1, 1.45], gap="large")

# ------------------------------------------------------------------ left column
with left:
    @st.fragment(run_every=2)
    def health():
        ok, s = call("GET", AGENT, "/state")
        if not ok:
            st.warning("agent API unreachable")
            return
        st.subheader("Service health")
        canary = s["canary"]
        strip = "".join("🟩" if c["ok"] else "🟥" for c in canary) or "…"
        fails = s["consecutive_failures"]
        if canary and canary[-1]["ok"]:
            st.success("**Customer journey: OK**: robot buyer books and receives a ticket")
        elif canary:
            st.error(f"**Customer journey: FAILING** ({fails} in a row): {canary[-1]['error']}")
        st.caption("Robot buyer, last runs: " + strip)

        st.markdown("**Components** (what a normal dashboard shows)")
        cont = s["containers"]
        if isinstance(cont, dict) and "error" not in cont:
            for svc, c in cont.items():
                st.markdown(f"- `{svc}`: {STATE_ICON.get(c.get('state'), c.get('state'))} · restarts: {c.get('restarts', '?')}")
        q = s["queue"]
        if isinstance(q, dict) and "error" not in q:
            st.markdown(f"- `queue`: **{q['depth']}** jobs waiting · dead-letter: **{q['dead_letter']}**")
        o = s["orders"]
        if isinstance(o, list):
            st.markdown("- `orders`: " + (" · ".join(f"{r['ticket_status']}: **{r['n']}**" for r in o) or "none yet"))

        inc = s["incident"]
        st.markdown("**Incident**")
        if inc:
            st.info(f"{inc['id']} · {STATUS_BADGE.get(inc['status'], inc['status'])}")
        else:
            st.caption("No incident so far.")

    health()

    if os.environ.get("SHOW_CHAOS") == "1":
        st.subheader("Break something")
        st.caption("Faults are injected from outside the app, the same way real failures happen.")
        ok, faults = call("GET", CHAOS, "/faults")
        if ok:
            for name, desc in faults.items():
                if st.button(f"💥 {name}", use_container_width=True, help=desc, key=f"f_{name}"):
                    okk, res = call("POST", CHAOS, f"/inject/{name}", timeout=20)
                    st.toast("Fault injected" if okk else f"Failed: {res}")
            if st.button("🎲 Random fault (blind)", use_container_width=True, type="primary"):
                okk, res = call("POST", CHAOS, "/inject/random", timeout=20)
                st.toast("A fault was injected. Which one? Let the agent find out." if okk else f"Failed: {res}")
        else:
            st.warning("Chaos service unreachable")
    else:
        st.caption("Failures are injected from a separate tool (Chaos Console, port 8200) or by hand with "
                   "docker commands. This screen only observes and responds.")

    with st.expander("🛡️ Safety rules the agent cannot bypass"):
        for k, v in state0["policy_rules"].items():
            st.markdown(f"**{k}** {v}")

# ------------------------------------------------------------------ right column: live healing
PHASES = [("diagnose", "Diagnose"), ("policy", "Policy check"), ("act", "Act"), ("verify", "Verify"), ("decision", "Decision")]
STEP_ICON = {"running": "⏳", "ok": "✅", "failed": "❌", "blocked": "⛔", "waiting": "✋", "skipped": "⏭️",
             "pending": "⚪", "not reached": "▫️"}
MODE_BADGE = {"shadow": "🔵 SHADOW", "approval": "🟠 APPROVAL", "autonomous": "🟢 AUTONOMOUS"}
OUTCOME_ICON = {"resolved": "✅", "partial": "🟠", "retry": "🔁", "escalated": "🔴"}
META_TOOLS = {"record_diagnosis", "escalate", "verify_recovery", "final_report"}


def mmss(sec):
    sec = int(max(sec, 0))
    return f"{sec // 60}:{sec % 60:02d}"


def md_cell(x, n=160):
    return str(x if x is not None else "").replace("|", "\\|").replace("\n", " ")[:n]


def group_by_attempt(evs):
    """Events of one incident -> {attempt n: [events]}; events after a step event belong to that step's attempt."""
    groups, cur = {}, 0
    for e in evs:
        if e["type"] == "step":
            cur = e.get("attempt") or 0
        groups.setdefault(cur, []).append(e)
    return groups


def read_calls(evs):
    """Read-only tool calls of one attempt: [{tool, why, result}] (a call followed by a policy event was an action)."""
    calls, why, pend = [], None, None
    for e in evs:
        t = e["type"]
        if t == "thought":
            why = e["title"]
        elif t == "tool":
            name = e["title"].split("(")[0]
            pend = {"tool": e["title"], "why": why, "result": None}
            why = None
            if name not in META_TOOLS:
                calls.append(pend)
        elif t == "result" and pend is not None and pend["result"] is None:
            pend["result"] = e["title"].split("→", 1)[-1].strip()
        elif t == "policy" and pend in calls:
            calls.remove(pend)
            pend = None
    return calls


def phase_state(steps, phase, closed, approvals):
    ph = [e for e in steps if e.get("phase") == phase]
    if phase == "act" and approvals:
        pol = [e for e in steps if e.get("phase") == "policy"]
        if pol and pol[-1]["status"] == "waiting" and not [e for e in ph if e["id"] > pol[-1]["id"]]:
            return "waiting", "Waiting for operator approval", ph
    if not ph:
        return ("not reached" if closed else "pending"), ("not reached" if closed else "not started yet"), ph
    return ph[-1]["status"], ph[-1]["title"], ph


def raw_json(evs):
    st.caption("raw JSON")
    st.json(evs, expanded=False)


def render_phase(phase, evs, steps, ph, approvals, timeout_s, rules_help):
    if phase == "diagnose":
        calls = read_calls(evs)
        for c in calls:
            st.markdown(f"🔧 `{md_cell(c['tool'], 120)}`" + (f"  \n💭 *{md_cell(c['why'], 200)}*" if c["why"] else ""))
            if c["result"]:
                st.caption(md_cell(c["result"], 220))
        if not calls:
            st.caption("No read-only tool calls yet.")
        diag = next((e["detail"].get("diagnosis") for e in reversed(ph) if e["status"] == "ok" and e.get("detail")), None)
        if diag:
            with st.container(border=True):
                st.markdown(f"**🩺 Diagnosis** · confidence **{diag.get('confidence')}**")
                st.markdown(f"**Root cause:** {diag.get('root_cause')}")
                for ev in diag.get("evidence") or []:
                    st.markdown(f"- {md_cell(ev, 240)}")
                if diag.get("planned_action"):
                    st.markdown(f"**Planned action:** `{md_cell(diag.get('planned_action'), 200)}`")
    elif phase == "policy":
        if not ph:
            st.caption("No state-changing action proposed yet.")
        for e in ph:
            d = e.get("detail") or {}
            st.markdown(f"**{d.get('tool')}** `{md_cell(d.get('args'), 140)}` → decision **{str(d.get('decision')).upper()}**")
            rows = ["| rule | | reason |", "|---|---|---|"]
            for r in d.get("rules") or []:
                label = "R0 diagnosis-first" if r["id"] == "R0" else f"{r['id']} {md_cell(rules_help.get(r['id'], ''), 34)}"
                rows.append(f"| {label} | {'✅' if r['ok'] else '❌'} | {md_cell(r.get('note'), 200)} |")
            st.markdown("\n".join(rows))
    elif phase == "act":
        for a in approvals:
            left_s = a["ts"] + timeout_s - time.time()
            with st.container(border=True):
                st.warning(f"**Approval needed:** `{a['tool']}({md_cell(a['args'], 160)})`\n\n{a['reason']}\n\n"
                           f"⏱️ auto-denied in **{mmss(left_s)}**")
                b1, b2, _ = st.columns([1, 1, 2])
                if b1.button("✅ Approve", key=f"ap_{a['id']}"):
                    call("POST", AGENT, f"/approvals/{a['id']}", json={"decision": "approve"})
                    st.rerun(scope="fragment")
                if b2.button("⛔ Deny", key=f"dn_{a['id']}"):
                    call("POST", AGENT, f"/approvals/{a['id']}", json={"decision": "deny"})
                    st.rerun(scope="fragment")
        for e in ph:
            d = e.get("detail") or {}
            if e["status"] == "running":
                continue
            st.markdown(f"{STEP_ICON.get(e['status'], '•')} **{d.get('tool')}** `{md_cell(d.get('args'), 160)}`: {e['title']}")
            if d.get("result") is not None:
                st.json(d["result"], expanded=False)
        if not ph and not approvals:
            st.caption("No action executed yet.")
    elif phase == "verify":
        v = next((e.get("detail") for e in reversed(ph) if e["status"] != "running" and e.get("detail")), None)
        if ph and ph[-1]["status"] == "running":
            st.info("Verifying: the robot customer runs over a time window…")
        if v:
            badge = {"recovered": "🟢 RECOVERED", "partial": "🟠 PARTIAL", "failed": "🔴 FAILED"}.get(v.get("verdict"), v.get("verdict"))
            st.markdown(f"**Verdict: {badge}**: {v.get('why')}")
            c = v.get("checks") or {}
            j = c.get("journeys") or {}
            stuck = c.get("stuck_orders") or []
            dups = c.get("duplicate_tickets") or []
            st.markdown(
                f"- Canary window ({c.get('canary_window_s', '?')}s): **{j.get('passed', '?')}/{j.get('runs', '?')}** runs passed"
                + (f" · failures: {md_cell('; '.join(map(str, j.get('failures') or [])), 200)}" if j.get("failures") else "")
                + f"\n- Queue depth: **{c.get('queue_depth', '?')}** · dead-letter: **{c.get('dead_letter_depth', '?')}**"
                + f"\n- Stuck orders: **{len(stuck)}**" + (" (" + ", ".join(f"#{o['id']} {o.get('age_s')}s" for o in stuck) + ")" if stuck else "")
                + f"\n- Duplicate tickets: **{len(dups)}**" + (" (" + ", ".join(f"order #{d['order_id']}×{d['n']}" for d in dups) + ")" if dups else ""))
        elif not ph:
            st.caption("The verifier runs automatically after every successful change (or when the attempt ends).")
    elif phase == "decision":
        d = (ph[-1].get("detail") or {}) if ph else {}
        if d:
            st.markdown(f"{OUTCOME_ICON.get(d.get('outcome'), '•')} **{str(d.get('outcome')).upper()}**: {d.get('reason')}")
        else:
            st.caption("No decision yet.")
    if ph:
        raw_json(ph)


def attempt_summary(n, evs):
    steps = [e for e in evs if e["type"] == "step"]
    diag = next((e["detail"]["diagnosis"] for e in steps if e.get("phase") == "diagnose" and e["status"] == "ok"
                 and (e.get("detail") or {}).get("diagnosis")), {})
    acts = [e["title"] for e in steps if e.get("phase") in ("policy", "act") and e["status"] in ("blocked", "failed", "ok", "skipped")
            and not (e.get("phase") == "policy" and e["status"] == "ok")]
    ver = next((e["detail"] for e in reversed(steps) if e.get("phase") == "verify" and e["status"] != "running" and e.get("detail")), None)
    dec = next((e["detail"] for e in reversed(steps) if e.get("phase") == "decision" and e.get("detail")), None)
    out = [f"**Attempt {n}**: diagnosis: {md_cell(diag.get('root_cause') or 'none recorded', 160)}"]
    out += [f"  - {md_cell(a, 160)}" for a in acts] or ["  - no action taken"]
    if ver:
        out.append(f"  - verifier: **{ver.get('verdict', '?').upper()}**, {md_cell(ver.get('why'), 160)}")
    if dec:
        out.append(f"  - decision: **{dec.get('outcome')}**, {md_cell(dec.get('reason'), 200)}")
    return "\n".join(out)


def outcome_card(inc, detail):
    h = (detail or {}).get("handoff") or {}
    status = inc["status"]
    if status == "escalated":
        with st.container(border=True):
            st.error(f"🧑‍🚒 **Operator handoff**: {inc['id']} escalated ({inc.get('escalation_reason') or h.get('escalation_reason') or 'reason unknown'})")
            st.markdown(f"**Root cause hypothesis:** {h.get('root_cause_hypothesis') or 'none recorded'}"
                        + (f" (confidence {h['confidence']})" if h.get("confidence") is not None else ""))
            if h.get("evidence"):
                st.markdown("**Evidence:**\n" + "\n".join(f"- {md_cell(x, 240)}" for x in h["evidence"]))
            if h.get("attempts"):
                st.markdown("**Attempts tried:**\n" + "\n".join(
                    f"- #{a['n']}: {md_cell(a.get('action') or 'no action', 140)} → {a.get('verdict') or 'not verified'}"
                    for a in h["attempts"]))
            st.markdown(f"**Still broken:** {h.get('still_broken') or 'unknown'}")
            if h.get("suggested_operator_steps"):
                st.markdown("**Suggested operator steps:**\n" + "\n".join(f"1. {md_cell(x, 300)}" for x in h["suggested_operator_steps"]))
            if st.button("🔎 Re-investigate", key=f"reinv_{inc['id']}"):
                call("POST", AGENT, "/investigate")
                st.rerun(scope="fragment")
        return
    replays = h.get("proposed_replays") or []
    if status == "recovered":
        st.success(f"✅ **Resolved by agent**: {(inc.get('last_verify') or {}).get('why') or 'the verifier confirmed recovery'}")
    elif status == "partial":
        ids = {f"#{o}" for o in (h.get("pending_orders") or [])} | {f"#{r['order_id']}" for r in replays}
        st.warning(f"🟠 **Mitigated, {len(ids)} order(s) need follow-up** {', '.join(sorted(ids))}  \n"
                   f"Still broken: {h.get('still_broken') or 'see report'}")
    for r in replays:
        with st.container(border=True):
            st.markdown(f"Proposed: `replay_dead_job({r['job_id']})` for order #{r['order_id']}  \n*{r.get('note', '')}*")
            if r.get("status"):
                st.caption(f"{r['status']}: {md_cell(r.get('result'), 200)}")
                continue
            b1, b2, _ = st.columns([1, 1, 2])
            for btn, dec in ((b1, "approve"), (b2, "deny")):
                if btn.button("✅ Approve replay" if dec == "approve" else "✖️ Dismiss", key=f"rp_{dec}_{inc['id']}_{r['job_id']}"):
                    okk, res = call("POST", AGENT, f"/incidents/{inc['id']}/replays/{r['job_id']}", json={"decision": dec}, timeout=15)
                    st.toast(f"{dec}: {md_cell(res, 150)}" if okk else f"Failed: {md_cell(res, 150)}")
                    st.rerun(scope="fragment")


with right:
    _fast = st.session_state.get("live_fast", False)

    @st.fragment(run_every=1 if _fast else 3)
    def live_healing():
        ok, s = call("GET", AGENT, "/state")
        st.subheader("Live healing")
        if not ok:
            st.warning("agent API unreachable")
            return
        if s["busy"] != st.session_state.get("live_fast", False):   # 1 s refresh only while an incident is open
            st.session_state["live_fast"] = s["busy"]
            st.rerun()

        t1, t2 = st.columns([3, 1.4])
        on = t2.toggle("👣 Step-through", value=bool(s.get("step_through")),
                       help="Pause before every tool call, show the intent and its 'why', wait for Continue (auto after 60 s)")
        if on != bool(s.get("step_through")):
            call("POST", AGENT, "/stepmode", json={"on": on})
            st.rerun(scope="fragment")

        inc = s.get("incident")
        if not inc:
            t1.caption("No incident so far. The agent watches the robot customer and stuck orders / the dead-letter queue.")
            if (s.get("watcher") or {}).get("symptom"):
                st.info(f"Watcher sees: {s['watcher']['symptom']}")
            return
        okk, events = call("GET", AGENT, "/events?after=0")
        evs = [e for e in (events if okk and isinstance(events, list) else []) if e.get("incident") == inc["id"]]
        okd, detail = call("GET", AGENT, f"/incidents/{inc['id']}")
        detail = detail if okd else {}
        closed = inc["status"] != "investigating"
        approvals = [a for a in s.get("approvals", []) if a.get("incident") == inc["id"]]
        timeout_s = float(s.get("approval_timeout_s") or 180)

        # ---- header
        with st.container(border=True):
            st.markdown(f"#### {inc['id']} · {STATUS_BADGE.get(inc['status'], inc['status'])}")
            st.markdown(f"**Trigger:** {md_cell(inc['trigger'], 300)}")
            k, mx = inc.get("attempt") or len(detail.get("attempts") or []), inc.get("max_attempts") or s.get("heal_max_attempts") or 3
            elapsed = (inc["ended"] or time.time()) - inc["started"]
            mode_line = MODE_BADGE.get(inc["mode"], inc["mode"])
            if inc["mode"] != s["mode"]:
                mode_line += f" (new incidents: {MODE_BADGE.get(s['mode'], s['mode'])})"
            h1, h2, h3 = st.columns(3)
            h1.markdown(f"Mode: **{mode_line}**")
            h2.markdown(f"Attempts used **{k} / {mx}**")
            h3.markdown(f"Elapsed **{mmss(elapsed)}**" + ("" if closed else " ⏳"))
            det = next((e for e in evs if e["type"] == "step" and e.get("phase") == "detect"), None)
            if det:
                st.caption(f"{hhmmss(det['ts'])} {det['title']}")

        pause = s.get("pause")
        if pause and pause.get("incident") == inc["id"]:
            with st.container(border=True):
                st.info(f"⏸️ **Paused before** `{pause['tool']}({md_cell(pause.get('args'), 160)})`  \n"
                        f"💭 *{md_cell(pause.get('why') or 'no why given', 240)}*  \n"
                        f"auto-continue in **{mmss(pause['deadline'] - time.time())}**")
                if st.button("▶️ Continue", key=f"cont_{pause['ts']}"):
                    call("POST", AGENT, "/stepmode/continue")
                    st.rerun(scope="fragment")

        groups = group_by_attempt(evs)
        nums = sorted(n for n in groups if n > 0)
        if not nums:
            if not evs:
                st.caption("No events yet for this incident.")
            elif closed:
                st.caption("This incident has no attempt data (it was handled by an older agent version). See the event log and report.")
            else:
                st.caption("Detected; the first attempt is starting…")
        else:
            rules_help = state0.get("policy_rules") or {}
            labels = [f"Attempt {n}" for n in nums]
            for n, tab in zip(nums, st.tabs(labels, default=labels[-1])):
                with tab:
                    aevs = groups[n]
                    steps = [e for e in aevs if e["type"] == "step"]
                    is_last = n == nums[-1]
                    att_closed = closed or not is_last
                    for phase, label in PHASES:
                        stt, summ, ph = phase_state(steps, phase, att_closed, approvals if is_last else [])
                        with st.expander(f"{STEP_ICON.get(stt, '•')} **{label}** · {md_cell(summ, 110)}",
                                         expanded=stt in ("running", "waiting") and not att_closed):
                            render_phase(phase, aevs, steps, ph, approvals if is_last else [], timeout_s, rules_help)
            failed = [n for n in nums if any(e.get("phase") == "decision" and (e.get("detail") or {}).get("outcome") in ("retry", "escalated")
                                             for e in groups[n] if e["type"] == "step")]
            if failed:
                with st.expander(f"📜 What was tried ({len(failed)} failed attempt(s))", expanded=False):
                    st.markdown("\n\n".join(attempt_summary(n, groups[n]) for n in nums))

        shown = {a["id"] for a in approvals} if nums else set()
        for a in [a for a in s.get("approvals", []) if a["id"] not in shown]:   # approvals the stepper could not place
            with st.container(border=True):
                st.warning(f"**Approval needed:** `{a['tool']}({md_cell(a['args'], 160)})`\n\n{a['reason']}")
                b1, b2, _ = st.columns([1, 1, 3])
                if b1.button("✅ Approve", key=f"ap_{a['id']}"):
                    call("POST", AGENT, f"/approvals/{a['id']}", json={"decision": "approve"})
                if b2.button("⛔ Deny", key=f"dn_{a['id']}"):
                    call("POST", AGENT, f"/approvals/{a['id']}", json={"decision": "deny"})

        if closed:
            last_v = next((e["detail"] for e in reversed(evs) if e["type"] == "step" and e.get("phase") == "verify"
                           and e["status"] != "running" and e.get("detail")), None)
            outcome_card({**inc, "last_verify": last_v}, detail)

        with st.expander("🗒️ Full event log (this incident)", expanded=False):
            for e in reversed([e for e in evs if e["type"] != "step"][-80:]):
                icon = ICON.get(e["type"], "•")
                st.markdown(f"`{hhmmss(e['ts'])}` {icon} {md_cell(e['title'], 220)}")

    live_healing()

# ------------------------------------------------------------------ incident report
st.divider()


@st.fragment(run_every=3)
def report():
    st.subheader("Incident report")
    ok, incs = call("GET", AGENT, "/incidents")
    if not ok or not incs:
        st.caption("The report appears here when an incident closes.")
        return
    latest = incs[-1]
    if not latest["has_brief"]:
        st.info(f"{latest['id']} is still being worked on…")
        return
    ok, full = call("GET", AGENT, f"/incidents/{latest['id']}")
    if ok:
        st.markdown(full["brief"])
        st.download_button("⬇️ Download report (.md)", full["brief"], file_name=f"{latest['id']}.md")


report()

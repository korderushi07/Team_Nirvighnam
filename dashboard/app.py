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
    st.caption(f"LLM: `{state0['llm']}`  ·  Test shop: {SHOP_PUBLIC}")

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

# ------------------------------------------------------------------ right column
with right:
    @st.fragment(run_every=2)
    def timeline():
        ok, s = call("GET", AGENT, "/state")
        okk, events = call("GET", AGENT, "/events?after=0")
        st.subheader("Agent reasoning (live)")
        if ok:
            for a in s["approvals"]:
                with st.container(border=True):
                    st.warning(f"**Approval needed:** `{a['tool']}({a['args']})`\n\n{a['reason']}")
                    b1, b2, _ = st.columns([1, 1, 3])
                    if b1.button("✅ Approve", key=f"ap_{a['id']}"):
                        call("POST", AGENT, f"/approvals/{a['id']}", json={"decision": "approve"})
                    if b2.button("⛔ Deny", key=f"dn_{a['id']}"):
                        call("POST", AGENT, f"/approvals/{a['id']}", json={"decision": "deny"})
        box = st.container(height=520, border=True)
        if okk and events:
            for e in reversed(events[-80:]):
                icon = ICON.get(e["type"], "•")
                if e["type"] == "result":
                    box.caption(f"{hhmmss(e['ts'])}  {icon} {e['title']}")
                elif e["type"] == "thought":
                    box.markdown(f"`{hhmmss(e['ts'])}` {icon} *{e['title']}*")
                else:
                    box.markdown(f"`{hhmmss(e['ts'])}` {icon} **{e['title']}**")
        else:
            box.caption("Waiting for something to happen. Inject a failure from the Chaos Console "
                        "(http://localhost:8200) or by hand with docker commands.")

    timeline()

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

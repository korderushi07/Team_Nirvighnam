"""Chaos control API (used by the dashboard's 'Break something' buttons)."""
import os

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse

import faults
from infra import DockerInfra

E = os.environ.get
env = faults.ChaosEnv(
    infra=DockerInfra({"shop": E("C_SHOP", "tn-shop"), "worker": E("C_WORKER", "tn-worker"),
                       "provider": E("C_PROVIDER", "tn-provider")}),
    shop_url=E("SHOP_URL", "http://shop:8000"),
    admin_db_url=E("DATABASE_ADMIN_URL", "postgresql://shop:shop@db:5432/shop"),
    redis_url=E("REDIS_URL", "redis://redis:6379/0"),
    config_dir=E("CONFIG_DIR", "/config"),
)
app = FastAPI(title="Chaos controller")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

CONSOLE_HTML = r"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Chaos Console</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body{background:#0f1115;color:#e6e6e6;font-family:system-ui,Segoe UI,sans-serif;max-width:760px;margin:40px auto;padding:0 20px}
  h1{margin:0 0 4px} p.sub{color:#9aa0a6;margin:0 0 28px}
  h2{font-size:1.05rem;color:#cfd3d8;border-bottom:1px solid #2a2e36;padding-bottom:6px;margin-top:32px}
  button{display:block;width:100%;text-align:left;background:#1b1f27;color:#e6e6e6;border:1px solid #2f3440;
         border-radius:8px;padding:12px 14px;margin:8px 0;font-size:.95rem;cursor:pointer}
  button:hover{background:#242a35} button:disabled{opacity:.5;cursor:wait}
  button small{display:block;color:#9aa0a6;margin-top:3px}
  button.random{background:#7f1d1d;border-color:#b91c1c;font-weight:600}
  button.random:hover{background:#991b1b}
  #status{min-height:1.4em;margin-top:14px;color:#fbbf24}
  pre{background:#161a21;border:1px solid #2a2e36;border-radius:8px;padding:10px 12px;overflow-x:auto;
      font-size:.85rem;margin:8px 0;white-space:pre-wrap;word-break:break-all}
</style></head><body>
<h1>Chaos Console</h1>
<p class="sub">The adversary tool. It breaks the shop from outside. The Control Room (port 8501) only observes and responds.</p>

<h2>Inject a fault</h2>
<div id="faults">Loading faults...</div>
<button class="random" id="random">Random fault (blind)<small>Injects one fault and does not tell you which.</small></button>
<div id="status"></div>

<h2>Or break it yourself</h2>
<pre>docker pause tn-provider</pre>
<pre>docker unpause tn-provider</pre>
<pre>docker stop tn-worker</pre>
<pre>docker compose restart redis</pre>
<pre>Invoke-RestMethod -Method Post -Uri http://localhost:8000/checkout -ContentType 'application/json' -Body '{"event_id": 1, "seat": "ZZ99", "email": "a@b.com"}'</pre>

<script>
const status = document.getElementById('status');
function lock(on){ document.querySelectorAll('button').forEach(b => b.disabled = on); }
async function inject(path, label, blind){
  lock(true); status.textContent = 'Injecting...';
  try {
    const r = await fetch(path, {method: 'POST'});
    if (!r.ok) { status.textContent = 'Failed: ' + (await r.text()).slice(0, 200); return; }
    status.textContent = blind ? 'A fault was injected. Which one? Let the agent find out.'
                               : 'Injected: ' + label;
  } catch (e) { status.textContent = 'Failed: ' + e; }
  finally { lock(false); }
}
document.getElementById('random').onclick = () => inject('/inject/random', null, true);
fetch('/faults').then(r => r.json()).then(faults => {
  const box = document.getElementById('faults'); box.textContent = '';
  for (const [name, desc] of Object.entries(faults)) {
    const b = document.createElement('button');
    b.textContent = name;
    const s = document.createElement('small'); s.textContent = desc; b.appendChild(s);
    b.onclick = () => inject('/inject/' + encodeURIComponent(name), name, false);
    box.appendChild(b);
  }
}).catch(e => { document.getElementById('faults').textContent = 'Could not load faults: ' + e; });
</script>
</body></html>
"""


@app.get("/", response_class=HTMLResponse)
def console():
    return CONSOLE_HTML


@app.get("/faults")
def list_faults():
    return faults.FAULTS


@app.post("/inject/random")
def inject_random(seed: int | None = None):
    return faults.inject_random(env, seed)


@app.post("/inject/{name}")
def inject(name: str):
    if name not in faults.FAULTS:
        raise HTTPException(404, "unknown fault")
    try:
        return faults.inject(env, name)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"{type(e).__name__}: {e}")


@app.post("/reset")
def reset():
    try:
        return faults.reset(env)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"{type(e).__name__}: {e}")

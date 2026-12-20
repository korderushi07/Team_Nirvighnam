"""Control Room web server: serves the single-page dashboard and proxies the agent + chaos APIs (no CORS needed)."""
import os
from pathlib import Path

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

AGENT = os.environ.get("AGENT_URL", "http://agent:8100")
CHAOS = os.environ.get("CHAOS_URL", "http://chaos:8200")
CONFIG = {
    "shop_url": os.environ.get("SHOP_PUBLIC_URL", "http://localhost:8000"),
    "chaos_url": os.environ.get("CHAOS_PUBLIC_URL", "http://localhost:8200"),
    "tz": os.environ.get("DISPLAY_TZ", "Asia/Kolkata"),
    "show_chaos": os.environ.get("SHOW_CHAOS") == "1",
}
STATIC = Path(__file__).parent / "static"
UPSTREAM = {"agent": AGENT, "chaos": CHAOS}
ADMIN_TOKEN_FILE = Path(os.environ.get("ADMIN_TOKEN_FILE", "/agent-state/admin.token"))


def admin_token():
    """Injected server-side into agent calls; never sent to the browser. Env wins, else the file the agent
    generates in ./state (re-read each call, so it works even if the agent started after the dashboard)."""
    token = os.environ.get("NIRVIGHNAM_ADMIN_TOKEN", "").strip()
    if token:
        return token
    try:
        return ADMIN_TOKEN_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return ""

app = FastAPI(title="Control Room")
client = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=4.0))

if (STATIC / "assets").exists():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/config")
def config():
    return CONFIG


@app.api_route("/api/{target}/{path:path}", methods=["GET", "POST", "PUT", "DELETE"])
async def proxy(target: str, path: str, request: Request):
    base = UPSTREAM.get(target)
    if not base:
        return JSONResponse({"error": "unknown upstream"}, status_code=404)
    try:
        r = await client.request(request.method, f"{base}/{path}", params=request.query_params,
                                 content=await request.body(),
                                 headers={
                                     "content-type": request.headers.get("content-type", "application/json"),
                                     "x-project-token": request.headers.get("x-project-token", ""),
                                     **({"x-admin-token": admin_token()} if target == "agent" else {}),
                                 })
    except httpx.HTTPError as e:
        return JSONResponse({"error": f"{target} unreachable: {str(e)[:150]}"}, status_code=502)
    return Response(r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))


@app.get("/{path:path}")
def spa(path: str):
    if path and (STATIC / path).is_file():
        return FileResponse(STATIC / path)
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-store"})

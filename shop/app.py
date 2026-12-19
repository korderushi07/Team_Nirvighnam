"""TicketNest shop: the customer-facing website/API of the test service.

Deliberate realism: /health only says the web process is alive (like most real
health checks), and /checkout does NOT validate the seat label. A missing
validation like this is a very common real-world root cause.
"""
import json
import logging
import os
import uuid
from contextlib import contextmanager

import psycopg2
import redis
from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO, format="%(asctime)s shop %(levelname)s %(message)s")
log = logging.getLogger("shop")

DATABASE_URL = os.environ["DATABASE_URL"]
REDIS_URL = os.environ["REDIS_URL"]
r = redis.Redis.from_url(REDIS_URL, decode_responses=True)

app = FastAPI(title="TicketNest shop")


@contextmanager
def db():
    conn = psycopg2.connect(DATABASE_URL, connect_timeout=3)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


class Checkout(BaseModel):
    event_id: int
    seat: str
    email: str


@app.get("/health")
def health():
    # Only proves the web process is up. Says nothing about whether tickets get issued.
    return {"status": "ok"}


@app.get("/events")
def events():
    with db() as conn, conn.cursor() as cur:
        cur.execute("SELECT id, name, venue FROM events ORDER BY id")
        return [{"id": i, "name": n, "venue": v} for i, n, v in cur.fetchall()]


@app.post("/checkout")
def checkout(c: Checkout):
    if "@" not in c.email or not c.seat.strip() or len(c.seat) > 20:
        raise HTTPException(status_code=400, detail="invalid email or seat")
    # NOTE: seat format is NOT validated here (e.g. 'A12' vs anything else).
    try:
        with db() as conn, conn.cursor() as cur:
            cur.execute(
                "INSERT INTO orders (event_id, seat, email) VALUES (%s, %s, %s) RETURNING id",
                (c.event_id, c.seat, c.email),
            )
            order_id = cur.fetchone()[0]
    except Exception as e:  # noqa: BLE001
        log.error("checkout failed for %s: %s", c.email, str(e).strip().splitlines()[0])
        raise HTTPException(status_code=500, detail="checkout failed")

    job = {"job_id": uuid.uuid4().hex[:8], "order_id": order_id, "seat": c.seat, "email": c.email}
    r.lpush("jobs", json.dumps(job))
    log.info("order %s confirmed (seat=%r) -> queued job %s", order_id, c.seat, job["job_id"])
    return {
        "order_id": order_id,
        "status": "confirmed",
        "message": "Booking confirmed! Your ticket will be emailed shortly.",
    }


@app.get("/orders/{order_id}")
def get_order(order_id: int):
    with db() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, event_id, seat, email, status, ticket_status, ticket_code FROM orders WHERE id=%s",
            (order_id,),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="no such order")
    keys = ["id", "event_id", "seat", "email", "status", "ticket_status", "ticket_code"]
    return dict(zip(keys, row))


PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>TicketNest</title>
<style>body{font-family:system-ui;max-width:520px;margin:40px auto;padding:0 16px}
input,select,button{padding:8px;margin:4px 0;width:100%;box-sizing:border-box}
#out{margin-top:16px;padding:12px;background:#f3f6fa;border-radius:8px;white-space:pre-wrap}</style></head>
<body><h2>🎟️ TicketNest</h2>
<select id="ev"></select><input id="seat" placeholder="Seat, e.g. A12"><input id="email" placeholder="Email">
<button onclick="buy()">Pay & book</button><div id="out"></div>
<script>
fetch('/events').then(r=>r.json()).then(es=>{ev.innerHTML=es.map(e=>`<option value="${e.id}">${e.name} - ${e.venue}</option>`).join('')});
async function buy(){
  const r=await fetch('/checkout',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({event_id:+ev.value,seat:seat.value,email:email.value})});
  const j=await r.json(); out.textContent=JSON.stringify(j,null,2);
  if(j.order_id){const id=j.order_id;const t=setInterval(async()=>{
    const o=await (await fetch('/orders/'+id)).json();
    out.textContent=JSON.stringify(j,null,2)+'\\n\\nTicket: '+o.ticket_status+(o.ticket_code?' ('+o.ticket_code+')':'');
    if(o.ticket_status==='issued')clearInterval(t)},1500)}
}
</script></body></html>"""


@app.get("/", response_class=HTMLResponse)
def home():
    return PAGE

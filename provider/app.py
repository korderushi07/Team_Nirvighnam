"""Mock ticket-delivery provider (stands in for an external email/PDF ticket service)."""
import logging
import random
import string
import time

from fastapi import FastAPI
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO, format="%(asctime)s provider %(levelname)s %(message)s")
log = logging.getLogger("provider")
app = FastAPI(title="Ticket provider (mock)")


class Issue(BaseModel):
    order_id: int
    email: str
    seat: str


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/issue")
def issue(req: Issue):
    time.sleep(0.05)
    code = "TKT-%d-%s" % (req.order_id, "".join(random.choices(string.ascii_uppercase + string.digits, k=5)))
    log.info("issued %s for order %s", code, req.order_id)
    return {"ticket_code": code}

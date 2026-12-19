import os

import redis
import uvicorn

import settings as S
from api import create_app
from events import EventLog
from infra import DockerInfra
from llm import make_llm
from loop import Healer
from monitor import Canary, Monitor


def build(infra=None):
    events = EventLog(os.path.join(S.STATE_DIR, "events.jsonl"))
    r = redis.Redis.from_url(S.REDIS_URL, decode_responses=True)
    canary = Canary(S.SHOP_URL, S.CANARY_TICKET_TIMEOUT_S)
    monitor = Monitor(canary, S.CANARY_INTERVAL_S)
    healer = Healer(infra or DockerInfra(S.CONTAINERS), r, make_llm(), events, monitor, canary)
    return healer


if __name__ == "__main__":
    healer = build()
    healer.start()
    uvicorn.run(create_app(healer), host="0.0.0.0", port=8100, log_level="warning")

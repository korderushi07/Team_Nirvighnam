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
from operator_escalation import OperatorEscalationService
from project_connector import LocalDockerConnector
from project_control import ProjectControl
from project_registry import ProjectRegistry


def build(infra=None, escalation_service=None):
    events = EventLog(os.path.join(S.STATE_DIR, "events.jsonl"))
    r = redis.Redis.from_url(S.REDIS_URL, decode_responses=True)
    canary = Canary(S.SHOP_URL, S.CANARY_TICKET_TIMEOUT_S)
    monitor = Monitor(canary, S.CANARY_INTERVAL_S)
    healer = Healer(
        infra or DockerInfra(S.CONTAINERS),
        r,
        make_llm(),
        events,
        monitor,
        canary,
        escalation_service,
    )
    return healer


def ensure_admin_token(path):
    """Shared secret between the agent and the dashboard server (which mounts ./state read-only).
    Generated once if NIRVIGHNAM_ADMIN_TOKEN is not set; the browser never sees it."""
    import secrets
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            token = f.read().strip()
        if token:
            return token
    token = secrets.token_urlsafe(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(token)
    return token


if __name__ == "__main__":
    S.ADMIN_TOKEN = S.ADMIN_TOKEN or ensure_admin_token(os.path.join(S.STATE_DIR, "admin.token"))
    registry = ProjectRegistry(S.PROJECTS_DB_PATH)
    email_delivery = OperatorEscalationService(registry)
    project_control = ProjectControl(
        registry,
        LocalDockerConnector(),
        make_llm(),
        escalation_service=email_delivery,
    )
    healer = build(escalation_service=email_delivery)
    email_delivery.start()
    healer.start()
    project_control.start()
    uvicorn.run(
        create_app(healer, project_control, email_delivery),
        host="0.0.0.0",
        port=8100,
        log_level="warning",
    )

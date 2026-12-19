"""Fault injection, done from OUTSIDE the app (this is how chaos engineering works).

Nothing here toggles a flag inside the shop/worker/provider code. Each fault is something that
really happens in production: a bad customer input, a frozen dependency, a bad release,
a database mode change. The agent never sees this file.
"""
import random

import psycopg2
import redis
import requests
from psycopg2 import extensions

import deploys

FAULTS = {
    "poison_order": "A customer books with a malformed seat label that the shop never validated. "
                    "Booking says 'confirmed', but the worker crash-loops and blocks every ticket behind it.",
    "provider_freeze": "The ticket provider freezes (container paused). Worker calls time out; bookings pile up.",
    "bad_deploy": "A 'release' changes the worker's provider URL to a host that does not exist and restarts it.",
    "db_readonly": "The database flips to read-only. Fixing it needs a DB admin; the agent must escalate.",
}


class ChaosEnv:
    def __init__(self, infra, shop_url, admin_db_url, redis_url, config_dir):
        self.infra, self.shop_url, self.admin_db_url = infra, shop_url, admin_db_url
        self.r = redis.Redis.from_url(redis_url, decode_responses=True)
        self.config_dir = config_dir

    def admin(self):
        conn = psycopg2.connect(self.admin_db_url, connect_timeout=3)
        conn.autocommit = True
        return conn


def inject(env: ChaosEnv, name: str) -> dict:
    if name == "poison_order":
        resp = requests.post(env.shop_url + "/checkout",
                             json={"event_id": 1, "seat": "A 1/β", "email": "vip.customer@example.com"}, timeout=5)
        return {"fault": name, "detail": f"shop answered HTTP {resp.status_code}: {resp.text[:100]}"}
    if name == "provider_freeze":
        env.infra.pause("provider")
        return {"fault": name, "detail": "provider container paused"}
    if name == "bad_deploy":
        cur = deploys.current(env.config_dir, "worker")
        cur["provider_url"] = "http://provider-v2:9000"
        v = deploys.write_version(env.config_dir, "worker", cur, author="release-bot",
                                  note="Migrate worker to provider v2 endpoint")
        env.infra.restart("worker")
        return {"fault": name, "detail": f"worker config v{v} deployed and worker restarted"}
    if name == "db_readonly":
        conn = env.admin()
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT current_database()")
                db = extensions.quote_ident(cur.fetchone()[0], conn)
                cur.execute(f"ALTER DATABASE {db} SET default_transaction_read_only = on")
        finally:
            conn.close()
        return {"fault": name, "detail": "database set to read-only for new sessions"}
    raise KeyError(name)


def inject_random(env: ChaosEnv, seed=None) -> dict:
    name = random.Random(seed).choice(sorted(FAULTS))
    out = inject(env, name)
    out["random"] = True
    return out


def reset(env: ChaosEnv) -> dict:
    """Put the whole system back to a clean, healthy state (the operator's reset button)."""
    notes = []
    try:
        env.infra.unpause("provider")
        notes.append("provider unpaused")
    except Exception:  # noqa: BLE001
        pass
    conn = env.admin()
    try:
        with conn.cursor() as cur:
            cur.execute("SET default_transaction_read_only = off")
            cur.execute("SELECT current_database()")
            db = extensions.quote_ident(cur.fetchone()[0], conn)
            cur.execute(f"ALTER DATABASE {db} RESET default_transaction_read_only")
            cur.execute("TRUNCATE tickets, orders RESTART IDENTITY CASCADE")
        notes.append("database writable again, orders cleared")
    finally:
        conn.close()
    env.r.delete("jobs", "jobs:dead")
    deploys.reset_to_initial(env.config_dir, "worker")
    env.infra.restart("worker")
    notes.append("queues cleared, worker config back to v1, worker restarted")
    return {"reset": True, "notes": notes}

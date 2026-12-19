"""Ticket worker: takes jobs from the Redis queue and asks the provider to issue tickets.

Realistic behaviours (these are what make failures interesting):
  * The queue is processed strictly in order. The worker only removes a job after it
    succeeded, so one job that can never succeed blocks everything behind it.
  * An unexpected data error (invalid seat label) crashes the process; Docker restarts it
    and it picks up the same job again (crash loop).
  * Provider/network problems are retried forever.
  * Settings come from /config/worker.json, read at start-up (a 'deploy' = new file + restart).
"""
import json
import logging
import os
import re
import time

import psycopg2
import redis
import requests

logging.basicConfig(level=logging.INFO, format="%(asctime)s worker %(levelname)s %(message)s")
log = logging.getLogger("worker")

CONFIG_PATH = os.environ.get("CONFIG_PATH", "/config/worker.json")
DATABASE_URL = os.environ["DATABASE_URL"]
REDIS_URL = os.environ["REDIS_URL"]

cfg = json.load(open(CONFIG_PATH))
r = redis.Redis.from_url(REDIS_URL, decode_responses=True)
SEAT_RE = re.compile(r"^[A-H][1-9][0-9]?$")


def issue_ticket(job: dict) -> str:
    if not SEAT_RE.match(job["seat"]):
        raise ValueError(
            "invalid seat label %r on order %s (job %s)" % (job["seat"], job["order_id"], job["job_id"])
        )
    resp = requests.post(
        cfg["provider_url"] + "/issue",
        json={"order_id": job["order_id"], "email": job["email"], "seat": job["seat"]},
        timeout=cfg["provider_timeout_s"],
    )
    resp.raise_for_status()
    return resp.json()["ticket_code"]


def save_ticket(order_id: int, code: str) -> None:
    conn = psycopg2.connect(DATABASE_URL, connect_timeout=3)
    try:
        with conn, conn.cursor() as cur:
            cur.execute("INSERT INTO tickets (order_id, code) VALUES (%s, %s)", (order_id, code))
            cur.execute(
                "UPDATE orders SET ticket_status='issued', ticket_code=%s, ticket_issued_at=now() WHERE id=%s",
                (code, order_id),
            )
    finally:
        conn.close()


def main() -> None:
    log.info("worker starting: config version %s, provider %s", cfg["version"], cfg["provider_url"])
    while True:
        try:
            raw = r.lindex("jobs", -1)  # oldest job; stays in the queue until it succeeds
        except redis.RedisError as e:
            log.error("redis error: %s", e)
            time.sleep(2)
            continue
        if raw is None:
            time.sleep(cfg["poll_interval_s"])
            continue
        job = json.loads(raw)
        try:
            code = issue_ticket(job)  # ValueError (bad data) is NOT caught -> process crashes
            save_ticket(job["order_id"], code)
        except (requests.RequestException, psycopg2.Error) as e:
            log.error("job %s (order %s) failed: %s: %s -- retrying in 2s",
                      job["job_id"], job["order_id"], type(e).__name__, str(e)[:320])
            time.sleep(2)
            continue
        r.lrem("jobs", 1, raw)
        log.info("ticket issued: order=%s code=%s", job["order_id"], code)


if __name__ == "__main__":
    main()

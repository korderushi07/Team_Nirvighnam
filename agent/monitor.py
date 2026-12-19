"""The canary buyer: a robot customer that runs the WHOLE journey (book -> ticket arrives).

This is the ground truth. Component health checks can all be green while this fails.
"""
import random
import threading
import time
from collections import deque

import requests


class Canary:
    def __init__(self, shop_url, ticket_timeout_s):
        self.shop_url = shop_url
        self.ticket_timeout_s = ticket_timeout_s

    def run_once(self) -> dict:
        t0 = time.time()
        res = {"ts": t0, "ok": False, "step": None, "error": None, "order_id": None, "latency_s": None}
        seat = random.choice("ABCDEFGH") + str(random.randint(1, 9))
        try:
            resp = requests.post(
                f"{self.shop_url}/checkout",
                json={"event_id": 1, "seat": seat, "email": f"canary-{int(t0 * 1000)}@canary.test"},
                timeout=5,
            )
        except Exception as e:  # noqa: BLE001
            res.update(step="checkout", error=f"{type(e).__name__}: {str(e)[:100]}")
            return res
        if resp.status_code != 200:
            res.update(step="checkout", error=f"checkout returned HTTP {resp.status_code}")
            return res
        order_id = resp.json()["order_id"]
        res["order_id"] = order_id
        deadline = t0 + self.ticket_timeout_s
        while time.time() < deadline:
            try:
                o = requests.get(f"{self.shop_url}/orders/{order_id}", timeout=3).json()
                if o.get("ticket_status") == "issued":
                    res.update(ok=True, step="done", latency_s=round(time.time() - t0, 2))
                    return res
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.5)
        res.update(step="ticket_wait", error=f"order {order_id} confirmed but no ticket after {self.ticket_timeout_s:.0f}s")
        return res


class Monitor(threading.Thread):
    def __init__(self, canary, interval_s, keep=80):
        super().__init__(daemon=True)
        self.canary = canary
        self.interval_s = interval_s
        self.results = deque(maxlen=keep)
        self._lock = threading.Lock()

    def run(self):
        while True:
            r = self.canary.run_once()
            with self._lock:
                self.results.append(r)
            time.sleep(self.interval_s)

    def recent(self, n=15):
        with self._lock:
            return list(self.results)[-n:]

    def consecutive_failures(self):
        with self._lock:
            n = 0
            for r in reversed(self.results):
                if r["ok"]:
                    break
                n += 1
            return n

    def first_failure_ts(self):
        with self._lock:
            ts = None
            for r in reversed(self.results):
                if r["ok"]:
                    break
                ts = r["ts"]
            return ts

    def last_ok(self):
        with self._lock:
            return bool(self.results) and self.results[-1]["ok"]

    def clear(self):
        with self._lock:
            self.results.clear()


class SymptomWatcher(threading.Thread):
    """Second trigger, read-only: orders stuck without a ticket, or a growing dead-letter queue.

    The text it produces contains only symptoms (order ids, ages, counts), never a cause. Orders that were already
    pending when the last incident closed are 'acknowledged' so they do not re-open the same incident forever.
    """

    def __init__(self, rows_fn, dead_len_fn, interval_s, pending_age_s):
        super().__init__(daemon=True)
        self.rows_fn, self.dead_len_fn = rows_fn, dead_len_fn
        self.interval_s, self.pending_age_s = interval_s, pending_age_s
        self._lock = threading.Lock()
        self.ack, self.dead_base, self._symptom, self.last_error = set(), None, None, None

    def run(self):
        while True:
            self.check()
            time.sleep(self.interval_s)

    def check(self):
        try:
            rows = self.rows_fn(
                "SELECT id, round(extract(epoch from now()-created_at)) AS age_s FROM orders "
                "WHERE ticket_status='pending' AND created_at < now() - make_interval(secs => %s) ORDER BY id LIMIT 20",
                (self.pending_age_s,))
            dead = int(self.dead_len_fn())
        except Exception as e:  # noqa: BLE001
            self.last_error = str(e)[:150]
            return None
        self.last_error = None
        with self._lock:
            if self.dead_base is None or dead < self.dead_base:
                self.dead_base = dead
            new = [r for r in rows if int(r["id"]) not in self.ack]
            parts = []
            if new:
                oldest = max(int(float(r["age_s"])) for r in new)
                parts.append(f"{len(new)} order(s) pending for more than {self.pending_age_s:.0f}s without a ticket: "
                             + ", ".join(f"#{r['id']}" for r in new[:10]) + f" (oldest {oldest}s)")
            if dead > self.dead_base:
                parts.append(f"dead-letter queue grew from {self.dead_base} to {dead} job(s)")
            self._symptom = "; ".join(parts) or None
            return self._symptom

    def symptom(self):
        with self._lock:
            return self._symptom

    def acknowledge(self):
        """At incident close: what is stranded now is known and in the report; only NEW symptoms trigger again."""
        try:
            rows = self.rows_fn("SELECT id FROM orders WHERE ticket_status='pending' ORDER BY id LIMIT 500")
            dead = int(self.dead_len_fn())
        except Exception as e:  # noqa: BLE001
            self.last_error = str(e)[:150]
            return
        with self._lock:
            self.ack |= {int(r["id"]) for r in rows}
            self.dead_base, self._symptom = dead, None

    def clear(self):
        with self._lock:
            self.ack, self.dead_base, self._symptom = set(), None, None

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

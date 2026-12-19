"""Append-only event log: this is what the dashboard timeline and the incident report read."""
import json
import os
import threading
import time


class EventLog:
    def __init__(self, path=None):
        self._lock = threading.Lock()
        self._events = []
        self._next = 1
        self.path = path
        if path:
            os.makedirs(os.path.dirname(path), exist_ok=True)

    def emit(self, type_, title, detail=None, incident=None, **extra):
        with self._lock:
            ev = {"id": self._next, "ts": time.time(), "type": type_, "title": title,
                  "detail": detail, "incident": incident, **extra}
            self._next += 1
            self._events.append(ev)
            if self.path:
                try:
                    with open(self.path, "a") as f:
                        f.write(json.dumps(ev, default=str) + "\n")
                except OSError:
                    pass
        return ev

    def since(self, after=0, limit=400):
        with self._lock:
            return [e for e in self._events if e["id"] > after][-limit:]

    def for_incident(self, incident_id):
        with self._lock:
            return [e for e in self._events if e["incident"] == incident_id]

    def clear(self):
        with self._lock:
            self._events = []

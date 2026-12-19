"""Persistent, local registry for independently monitored projects."""
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager


class ProjectRegistry:
    def __init__(self, path):
        self.path = path
        self._lock = threading.RLock()
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with self._connection() as db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS projects (
                    project_id TEXT PRIMARY KEY,
                    token_hash TEXT NOT NULL,
                    data TEXT NOT NULL
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS project_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id TEXT NOT NULL,
                    ts REAL NOT NULL,
                    type TEXT NOT NULL,
                    title TEXT NOT NULL,
                    data TEXT,
                    FOREIGN KEY(project_id) REFERENCES projects(project_id)
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS project_incidents (
                    incident_id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    started REAL NOT NULL,
                    data TEXT NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES projects(project_id)
                )
            """)

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        return db

    @contextmanager
    def _connection(self):
        db = self._connect()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def _hash_token(token):
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    @staticmethod
    def _slug(value):
        return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-"))[:48] or "project"

    def create(self, data):
        with self._lock, self._connection() as db:
            base = self._slug(data["project_name"])
            project_id = base
            suffix = 2
            while db.execute("SELECT 1 FROM projects WHERE project_id=?", (project_id,)).fetchone():
                project_id = f"{base[:44]}-{suffix}"
                suffix += 1
            token = secrets.token_urlsafe(32)
            project = {
                **data,
                "project_id": project_id,
                "connector_id": f"local-docker:{project_id}",
                "discovered_services": [],
                "service_whitelist": [],
                "monitoring_status": "not_started",
                "healing_permissions": {"restart_service": False},
                "created_at": time.time(),
                "connection_status": "pending",
                "mode": "shadow",
                "github": {"status": "not_verified", "branch": None, "checked_at": None},
                "connector": {"status": "not_tested", "engine_version": None, "checked_at": None},
                "latest_health": None,
                "health_history": [],
            }
            db.execute(
                "INSERT INTO projects(project_id, token_hash, data) VALUES (?, ?, ?)",
                (project_id, self._hash_token(token), json.dumps(project)),
            )
            return project, token

    def get(self, project_id):
        with self._lock, self._connection() as db:
            row = db.execute("SELECT data FROM projects WHERE project_id=?", (project_id,)).fetchone()
            return json.loads(row["data"]) if row else None

    def list(self):
        with self._lock, self._connection() as db:
            rows = db.execute("SELECT data FROM projects ORDER BY json_extract(data, '$.created_at')").fetchall()
            return [json.loads(row["data"]) for row in rows]

    def update(self, project_id, **patch):
        with self._lock, self._connection() as db:
            row = db.execute("SELECT data FROM projects WHERE project_id=?", (project_id,)).fetchone()
            if not row:
                return None
            project = json.loads(row["data"])
            project.update(patch)
            db.execute("UPDATE projects SET data=? WHERE project_id=?", (json.dumps(project), project_id))
            return project

    def rotate_token(self, project_id):
        """Issue a new project token; the old one stops working immediately. Returns None if unknown."""
        token = secrets.token_urlsafe(32)
        with self._lock, self._connection() as db:
            cursor = db.execute("UPDATE projects SET token_hash=? WHERE project_id=?",
                                (self._hash_token(token), project_id))
            if cursor.rowcount != 1:
                return None
        self.add_event(project_id, "security", "Project access token rotated by an administrator", None)
        return token

    def authorize(self, project_id, token):
        if not token:
            return False
        with self._lock, self._connection() as db:
            row = db.execute("SELECT token_hash FROM projects WHERE project_id=?", (project_id,)).fetchone()
            return bool(row and hmac.compare_digest(row["token_hash"], self._hash_token(token)))

    def add_event(self, project_id, event_type, title, data=None):
        with self._lock, self._connection() as db:
            cursor = db.execute(
                "INSERT INTO project_events(project_id, ts, type, title, data) VALUES (?, ?, ?, ?, ?)",
                (project_id, time.time(), event_type, title, json.dumps(data) if data is not None else None),
            )
            db.execute(
                "DELETE FROM project_events WHERE project_id=? AND id NOT IN "
                "(SELECT id FROM project_events WHERE project_id=? ORDER BY id DESC LIMIT 1000)",
                (project_id, project_id),
            )
            return cursor.lastrowid

    def events(self, project_id, after=0, limit=200):
        """after=0: the latest `limit` events (oldest first); after>0: the next events after that id."""
        with self._lock, self._connection() as db:
            if after:
                rows = db.execute(
                    "SELECT id, ts, type, title, data FROM project_events "
                    "WHERE project_id=? AND id>? ORDER BY id LIMIT ?",
                    (project_id, after, limit),
                ).fetchall()
            else:
                rows = db.execute(
                    "SELECT id, ts, type, title, data FROM project_events "
                    "WHERE project_id=? ORDER BY id DESC LIMIT ?",
                    (project_id, limit),
                ).fetchall()[::-1]
            return [{**dict(row), "data": json.loads(row["data"]) if row["data"] else None} for row in rows]

    def put_incident(self, project_id, incident):
        with self._lock, self._connection() as db:
            db.execute(
                "INSERT OR REPLACE INTO project_incidents(incident_id, project_id, status, started, data) "
                "VALUES (?, ?, ?, ?, ?)",
                (incident["id"], project_id, incident["status"], incident["started"], json.dumps(incident)),
            )

    def update_incident(self, incident):
        with self._lock, self._connection() as db:
            db.execute(
                "UPDATE project_incidents SET status=?, data=? WHERE incident_id=?",
                (incident["status"], json.dumps(incident), incident["id"]),
            )

    def incidents(self, project_id):
        with self._lock, self._connection() as db:
            rows = db.execute(
                "SELECT data FROM project_incidents WHERE project_id=? ORDER BY started DESC",
                (project_id,),
            ).fetchall()
            return [json.loads(row["data"]) for row in rows]

    def incident(self, project_id, incident_id):
        with self._lock, self._connection() as db:
            row = db.execute(
                "SELECT data FROM project_incidents WHERE project_id=? AND incident_id=?",
                (project_id, incident_id),
            ).fetchone()
            return json.loads(row["data"]) if row else None

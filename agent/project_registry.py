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
            db.execute("""
                CREATE TABLE IF NOT EXISTS email_deliveries (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    incident_id TEXT NOT NULL,
                    escalation_event_id TEXT NOT NULL,
                    dedupe_key TEXT UNIQUE,
                    parent_id TEXT,
                    recipient_email TEXT NOT NULL,
                    subject TEXT NOT NULL,
                    email_status TEXT NOT NULL CHECK (
                        email_status IN ('PENDING', 'PROCESSING', 'SENT', 'FAILED')
                    ),
                    trigger_reason TEXT NOT NULL,
                    pdf_filename TEXT,
                    csv_filename TEXT,
                    pdf_path TEXT,
                    csv_path TEXT,
                    snapshot_json TEXT NOT NULL,
                    triggered_at REAL NOT NULL,
                    sent_at REAL,
                    failure_stage TEXT,
                    failure_reason TEXT,
                    report_error TEXT,
                    delivery_error TEXT,
                    attempt_number INTEGER NOT NULL,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES projects(project_id),
                    FOREIGN KEY(parent_id) REFERENCES email_deliveries(id)
                )
            """)
            db.execute("""
                CREATE INDEX IF NOT EXISTS email_deliveries_incident_idx
                ON email_deliveries(project_id, incident_id, triggered_at DESC)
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

    def delete(self, project_id):
        """Erase a project and everything stored for it (events, incidents, email outbox).
        Returns the report file paths its email deliveries pointed at, or None if the project is unknown."""
        with self._lock, self._connection() as db:
            if not db.execute("SELECT 1 FROM projects WHERE project_id=?", (project_id,)).fetchone():
                return None
            rows = db.execute(
                "SELECT pdf_path, csv_path FROM email_deliveries WHERE project_id=?", (project_id,)
            ).fetchall()
            for table in ("email_deliveries", "project_incidents", "project_events"):
                db.execute(f"DELETE FROM {table} WHERE project_id=?", (project_id,))
            db.execute("DELETE FROM projects WHERE project_id=?", (project_id,))
        return [path for row in rows for path in (row["pdf_path"], row["csv_path"]) if path]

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

    @staticmethod
    def _email_delivery(row, include_internal=False):
        if not row:
            return None
        delivery = dict(row)
        if include_internal:
            delivery["snapshot"] = json.loads(delivery.pop("snapshot_json"))
        else:
            delivery.pop("snapshot_json", None)
            delivery.pop("pdf_path", None)
            delivery.pop("csv_path", None)
        return delivery

    def create_email_delivery(self, delivery):
        now = time.time()
        with self._lock, self._connection() as db:
            if delivery.get("dedupe_key"):
                existing = db.execute(
                    "SELECT * FROM email_deliveries WHERE dedupe_key=?",
                    (delivery["dedupe_key"],),
                ).fetchone()
                if existing:
                    return self._email_delivery(existing, include_internal=True), False

            attempt_number = delivery.get("attempt_number")
            if attempt_number is None:
                row = db.execute(
                    "SELECT MAX(attempt_number) AS latest FROM email_deliveries "
                    "WHERE project_id=? AND incident_id=? AND escalation_event_id=?",
                    (
                        delivery["project_id"],
                        delivery["incident_id"],
                        delivery["escalation_event_id"],
                    ),
                ).fetchone()
                attempt_number = (row["latest"] or 0) + 1

            insert = """
                INSERT INTO email_deliveries (
                    id, project_id, incident_id, escalation_event_id, dedupe_key,
                    parent_id, recipient_email, subject, email_status, trigger_reason,
                    pdf_filename, csv_filename, pdf_path, csv_path, snapshot_json,
                    triggered_at, sent_at, failure_stage, failure_reason, report_error,
                    delivery_error, attempt_number, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, NULL,
                          NULL, NULL, NULL, NULL, ?, ?, ?)
            """
            if delivery.get("dedupe_key"):
                insert += " ON CONFLICT(dedupe_key) DO NOTHING"
            cursor = db.execute(
                insert,
                (
                    delivery["id"],
                    delivery["project_id"],
                    delivery["incident_id"],
                    delivery["escalation_event_id"],
                    delivery.get("dedupe_key"),
                    delivery.get("parent_id"),
                    delivery["recipient_email"],
                    delivery["subject"],
                    delivery["trigger_reason"],
                    delivery.get("pdf_filename"),
                    delivery.get("csv_filename"),
                    delivery.get("pdf_path"),
                    delivery.get("csv_path"),
                    json.dumps(delivery["snapshot"], default=str),
                    delivery.get("triggered_at", now),
                    attempt_number,
                    now,
                    now,
                ),
            )
            if cursor.rowcount == 0 and delivery.get("dedupe_key"):
                existing = db.execute(
                    "SELECT * FROM email_deliveries WHERE dedupe_key=?",
                    (delivery["dedupe_key"],),
                ).fetchone()
                return self._email_delivery(existing, include_internal=True), False
            row = db.execute(
                "SELECT * FROM email_deliveries WHERE id=?", (delivery["id"],)
            ).fetchone()
            return self._email_delivery(row, include_internal=True), True

    def claim_pending_email_delivery(self):
        with self._lock, self._connection() as db:
            row = db.execute(
                "SELECT * FROM email_deliveries WHERE email_status='PENDING' "
                "ORDER BY triggered_at, created_at LIMIT 1"
            ).fetchone()
            if not row:
                return None
            changed = db.execute(
                "UPDATE email_deliveries SET email_status='PROCESSING', updated_at=? "
                "WHERE id=? AND email_status='PENDING'",
                (time.time(), row["id"]),
            ).rowcount
            if changed != 1:
                return None
            delivery = self._email_delivery(row, include_internal=True)
            delivery["email_status"] = "PROCESSING"
            return delivery

    def update_email_delivery(self, delivery_id, **patch):
        allowed = {
            "email_status",
            "sent_at",
            "failure_stage",
            "failure_reason",
            "report_error",
            "delivery_error",
            "pdf_filename",
            "csv_filename",
            "pdf_path",
            "csv_path",
        }
        unknown = set(patch) - allowed
        if unknown:
            raise ValueError(f"Unsupported email delivery fields: {sorted(unknown)}")
        if not patch:
            return self.get_email_delivery(delivery_id, include_internal=True)
        patch["updated_at"] = time.time()
        fields = ", ".join(f"{key}=?" for key in patch)
        values = [*patch.values(), delivery_id]
        with self._lock, self._connection() as db:
            db.execute(f"UPDATE email_deliveries SET {fields} WHERE id=?", values)
            row = db.execute(
                "SELECT * FROM email_deliveries WHERE id=?", (delivery_id,)
            ).fetchone()
            return self._email_delivery(row, include_internal=True)

    def get_email_delivery(
        self, delivery_id, incident_id=None, project_id=None, include_internal=False
    ):
        clauses = ["id=?"]
        values = [delivery_id]
        if incident_id is not None:
            clauses.append("incident_id=?")
            values.append(incident_id)
        if project_id is not None:
            clauses.append("project_id=?")
            values.append(project_id)
        with self._lock, self._connection() as db:
            row = db.execute(
                f"SELECT * FROM email_deliveries WHERE {' AND '.join(clauses)}",
                values,
            ).fetchone()
            return self._email_delivery(row, include_internal=include_internal)

    def email_delivery_history(self, incident_id, project_id=None):
        query = "SELECT * FROM email_deliveries WHERE incident_id=?"
        values = [incident_id]
        if project_id is not None:
            query += " AND project_id=?"
            values.append(project_id)
        query += " ORDER BY triggered_at DESC, attempt_number DESC"
        with self._lock, self._connection() as db:
            rows = db.execute(query, values).fetchall()
            return [self._email_delivery(row) for row in rows]

    def fail_interrupted_email_deliveries(self):
        now = time.time()
        with self._lock, self._connection() as db:
            db.execute(
                """
                UPDATE email_deliveries
                SET email_status='FAILED', failure_stage='worker_interrupted',
                    failure_reason='Delivery worker stopped before recording a result.',
                    delivery_error='Delivery worker stopped before recording a result.',
                    updated_at=?
                WHERE email_status='PROCESSING'
                """,
                (now,),
            )

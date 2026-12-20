"""Offline tests for incident-scoped operator email delivery."""
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("CONFIG_DIR", tempfile.mkdtemp())
os.environ.setdefault("STATE_DIR", tempfile.mkdtemp())
sys.path.insert(0, os.path.join(ROOT, "agent"))

import operator_escalation  # noqa: E402
import settings as S  # noqa: E402
from project_registry import ProjectRegistry  # noqa: E402


class OperatorEscalationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.registry = ProjectRegistry(os.path.join(self.temp.name, "projects.db"))
        self.project, _ = self.registry.create({"project_name": "TicketNest"})
        self.service = operator_escalation.OperatorEscalationService(self.registry)
        self.incident = {
            "id": "incident-1",
            "status": "escalated",
            "severity": "high",
            "started": 1_700_000_000,
            "title": "Booking processing failed",
            "summary": "The booking flow remains unavailable.",
            "handoff": {
                "reason": "Independent verification did not pass.",
                "next_steps_for_operator": ["Inspect the worker logs."],
            },
            "diagnosis": {"root_cause": "Worker queue processing is delayed."},
            "attempts": [{"n": 1, "action": "restart worker", "verdict": "failed"}],
        }

    def tearDown(self):
        self.temp.cleanup()

    def test_only_escalations_are_queued_and_event_is_idempotent(self):
        self.assertIsNone(
            self.service.enqueue(
                self.project["project_id"],
                {**self.incident, "status": "resolved"},
                [],
                "event-1",
            )
        )
        with mock.patch.object(S, "OPERATOR_EMAIL", "operator@example.com"):
            first = self.service.enqueue(
                self.project["project_id"], self.incident, [], "event-1"
            )
            duplicate = self.service.enqueue(
                self.project["project_id"], self.incident, [], "event-1"
            )

        self.assertEqual(first["id"], duplicate["id"])
        self.assertEqual(
            len(self.service.history("incident-1", self.project["project_id"])), 1
        )

    def test_report_and_csv_are_incident_scoped_and_redacted(self):
        snapshot = {
            "project_id": self.project["project_id"],
            "incident": self.incident,
            "events": [
                {
                    "id": 5,
                    "ts": 1_700_000_001,
                    "type": "tool",
                    "title": "restart worker",
                    "detail": {
                        "result": "=2+2",
                        "api_key": "do-not-export",
                    },
                }
            ],
        }
        csv_bytes = operator_escalation.build_incident_csv(snapshot)
        csv_text = csv_bytes.decode("utf-8")
        self.assertIn("'=2+2", csv_text)
        self.assertNotIn("do-not-export", csv_text)

        with mock.patch.object(S, "STATE_DIR", self.temp.name):
            pdf_path, filename, _ = operator_escalation.build_incident_pdf(snapshot)
        with open(pdf_path, "rb") as pdf_file:
            self.assertTrue(pdf_file.read().startswith(b"%PDF-"))
        self.assertIn("incident-1", filename)

    def test_smtp_message_uses_recorded_recipient_and_both_attachments(self):
        class FakeSMTP:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                self.exit_args = (exc_type, exc_value, traceback)
                return False

            def ehlo(self):
                pass

            def starttls(self, context=None):
                self.tls_context = context

            def login(self, _username, _password):
                self.credentials = (_username, _password)

            def send_message(self, message):
                self.message = message
                return {}

        pdf_path = os.path.join(self.temp.name, "report.pdf")
        csv_path = os.path.join(self.temp.name, "logs.csv")
        with open(pdf_path, "wb") as file:
            file.write(b"%PDF-test")
        with open(csv_path, "wb") as file:
            file.write(b"timestamp,incident_id\n")
        smtp = FakeSMTP()
        delivery = {
            "incident_id": "incident-1",
            "recipient_email": "recorded-operator@example.com",
            "trigger_reason": "Verification failed.",
            "snapshot": {"incident": self.incident},
        }

        with mock.patch.object(
            operator_escalation,
            "_email_config",
            return_value=(
                "smtp.example.com",
                587,
                "sender@example.com",
                "password",
                "sender@example.com",
                "recorded-operator@example.com",
            ),
        ) as config, mock.patch.object(
            operator_escalation.smtplib, "SMTP", return_value=smtp
        ):
            operator_escalation._send_email(delivery, pdf_path, csv_path)

        config.assert_called_once_with("recorded-operator@example.com")
        self.assertEqual(
            smtp.message["To"], "recorded-operator@example.com"
        )
        self.assertEqual(len(list(smtp.message.iter_attachments())), 2)

    def test_smtp_failure_is_not_recorded_as_success_and_can_be_retried(self):
        with mock.patch.object(S, "OPERATOR_EMAIL", "operator@example.com"), mock.patch.object(
            S, "STATE_DIR", self.temp.name
        ):
            queued = self.service.enqueue(
                self.project["project_id"],
                self.incident,
                [{"id": 1, "ts": 1_700_000_001, "type": "diagnosis"}],
                "event-2",
            )
            with mock.patch.object(
                operator_escalation, "_send_email", side_effect=OSError("SMTP unavailable")
            ):
                self.assertTrue(self.service.process_pending_once())

            failed = self.service.details("incident-1", queued["id"], self.project["project_id"])
            self.assertEqual(failed["email_status"], "FAILED")
            self.assertEqual(failed["failure_stage"], "smtp_delivery")
            self.assertIn("SMTP unavailable", failed["delivery_error"])

            retry = self.service.resend(
                self.project["project_id"], "incident-1", queued["id"]
            )
        self.assertEqual(retry["email_status"], "PENDING")
        self.assertEqual(retry["attempt_number"], 2)


if __name__ == "__main__":
    unittest.main()

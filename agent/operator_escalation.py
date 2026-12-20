"""Durable, incident-scoped operator email delivery."""
import csv
import html
import io
import json
import logging
import os
import re
import smtplib
import ssl
import threading
import time
import uuid
from datetime import datetime, timezone
from email.message import EmailMessage
from xml.sax.saxutils import escape

import settings as S

log = logging.getLogger(__name__)

_SECRET_KEY = re.compile(
    r"(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|authorization|credential|cookie)",
    re.IGNORECASE,
)
_SECRET_ASSIGNMENT = re.compile(
    r"(?i)\b(api[_-]?key|password|passwd|secret|access[_-]?token|authorization)"
    r"(\s*[:=]\s*)(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)"
)
_BEARER = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]+=*")
_FORMULA = re.compile(r"^\s*[=+\-@]")


class SMTPConfigurationError(ValueError):
    pass


def _redact(value):
    if isinstance(value, dict):
        return {
            str(key): "[REDACTED]" if _SECRET_KEY.search(str(key)) else _redact(item)
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_redact(item) for item in value]
    if isinstance(value, str):
        value = _SECRET_ASSIGNMENT.sub(r"\1\2[REDACTED]", value)
        return _BEARER.sub("Bearer [REDACTED]", value)
    return value


def _text(value, limit=5000):
    if value is None or value == "":
        return "Not available"
    if isinstance(value, (dict, list, tuple)):
        value = json.dumps(_redact(value), ensure_ascii=False, default=str)
    return str(_redact(value))[:limit]


def _timestamp(value):
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, timezone.utc).isoformat(timespec="seconds")
    return _text(value)


def _detail(event):
    value = event.get("detail", event.get("data"))
    return value if isinstance(value, dict) else {}


def _diagnosis(incident):
    diagnosis = incident.get("diagnosis")
    if isinstance(diagnosis, dict) and diagnosis:
        return diagnosis
    for attempt in reversed(incident.get("attempts") or []):
        candidate = attempt.get("diagnosis") if isinstance(attempt, dict) else None
        if isinstance(candidate, dict) and candidate:
            return candidate
    return {}


def _csv_cell(value):
    text = _text(value, limit=4000)
    if _FORMULA.match(text):
        return "'" + text
    return text


def build_incident_csv(snapshot):
    """Return UTF-8 CSV bytes containing only the incident-scoped event list."""
    output = io.StringIO(newline="")
    columns = (
        "timestamp",
        "incident_id",
        "log_id",
        "service_component",
        "log_level",
        "event_type",
        "agent_action",
        "action_result",
        "error_message",
        "execution_status",
    )
    writer = csv.DictWriter(output, fieldnames=columns, extrasaction="ignore")
    writer.writeheader()
    incident = snapshot.get("incident") or {}
    events = sorted(
        snapshot.get("events") or [],
        key=lambda event: event.get("ts", 0) or 0,
    )
    for event in events:
        detail = _detail(event)
        event_type = event.get("type") or event.get("kind") or "Not available"
        result = detail.get("result", detail.get("output"))
        if result is None and event_type in ("result", "act", "verify"):
            result = detail
        error = detail.get("error") or detail.get("exception")
        writer.writerow(
            {
                "timestamp": _csv_cell(_timestamp(event.get("ts"))),
                "incident_id": _csv_cell(incident.get("id")),
                "log_id": _csv_cell(event.get("id")),
                "service_component": _csv_cell(
                    detail.get("service")
                    or detail.get("component")
                    or detail.get("container")
                ),
                "log_level": _csv_cell(
                    detail.get("level") or detail.get("severity")
                ),
                "event_type": _csv_cell(event_type),
                "agent_action": _csv_cell(
                    event.get("title")
                    if event_type in ("tool", "act", "policy", "approval")
                    else None
                ),
                "action_result": _csv_cell(result),
                "error_message": _csv_cell(error),
                "execution_status": _csv_cell(
                    event.get("status") or detail.get("status")
                ),
            }
        )
    return output.getvalue().encode("utf-8")


def _paragraph(value, style, paragraph):
    text = escape(_text(value)).replace("\n", "<br/>")
    return paragraph(text, style)


def _report_story(snapshot, styles, Table, TableStyle, colors, Spacer, Paragraph):
    incident = snapshot.get("incident") or {}
    handoff = incident.get("handoff") or {}
    report = incident.get("report") or {}
    diagnosis = _diagnosis(incident) or (
        (incident.get("current_attempt") or {}).get("diagnosis") or {}
    )
    verifier = incident.get("verifier") or incident.get("last_verify") or {}
    project_id = snapshot.get("project_id") or incident.get("project_id")
    component = (
        (incident.get("proposal") or {}).get("args", {}).get("service")
        or incident.get("service")
        or "Not available"
    )
    title = incident.get("trigger") or incident.get("title")
    status = incident.get("status")
    severity = incident.get("severity")
    generated = datetime.now(timezone.utc).isoformat(timespec="seconds")

    story = [
        Paragraph("NIRVIGHNAM", styles["Brand"]),
        Paragraph("Incident Audit Report", styles["ReportTitle"]),
        Spacer(1, 8),
    ]
    metadata = [
        ["Incident ID", _text(incident.get("id"))],
        ["Generated (UTC)", generated],
        ["Severity", _text(severity)],
        ["Current status", _text(status)],
        ["Project / component", _text(project_id or component)],
    ]
    table = Table(
        [
            [
                _paragraph(label, styles["Label"], Paragraph),
                _paragraph(value, styles["Body"], Paragraph),
            ]
            for label, value in metadata
        ],
        colWidths=(120, 370),
        hAlign="LEFT",
    )
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#d8e0e8")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.extend([table, Spacer(1, 14)])

    def section(heading, entries):
        story.append(Paragraph(escape(heading), styles["Heading"]))
        for label, value in entries:
            story.append(
                Paragraph(
                    f"<b>{escape(label)}:</b> {escape(_text(value)).replace(chr(10), '<br/>')}",
                    styles["Body"],
                )
            )
        story.append(Spacer(1, 8))

    evidence = incident.get("evidence")
    if isinstance(evidence, dict):
        evidence = [json.dumps(_redact(evidence), ensure_ascii=False, default=str)]
    if not isinstance(evidence, list):
        evidence = []
    actions = incident.get("mutations") or incident.get("actions") or []
    attempts = incident.get("attempts") or []
    action_text = [
        f"Attempt {item.get('n', 'Not available')}: "
        f"{item.get('action') or item.get('tool') or 'No action recorded'}"
        f" — result/verdict: {item.get('verdict') or item.get('result') or 'Not available'}"
        for item in attempts
        if isinstance(item, dict)
    ]
    action_text.extend(
        _text(item)
        for item in actions
        if isinstance(item, (str, dict))
    )
    event_summary = [
        f"{_timestamp(event.get('ts'))} [{event.get('type') or event.get('kind') or 'event'}] "
        f"{event.get('title') or 'Not available'}"
        for event in snapshot.get("events", [])
        if isinstance(event, dict)
    ]
    next_steps = (
        handoff.get("next_steps_for_operator")
        or handoff.get("suggested_operator_steps")
        or report.get("next_steps_for_operator")
    )
    component_list = incident.get("affected_services") or incident.get("affected")

    section(
        "1. Incident Overview",
        [
            ("Incident title / trigger", title),
            ("Affected service or component", component),
            ("Description", incident.get("summary") or report.get("summary")),
            ("Detection time (UTC)", _timestamp(incident.get("first_failure") or incident.get("started"))),
            ("Current system condition", verifier.get("why") or report.get("still_broken")),
        ],
    )
    section(
        "2. Root Cause Analysis",
        [
            ("Agent diagnosis (not independently confirmed)", diagnosis.get("root_cause") or handoff.get("root_cause_hypothesis")),
            ("Contributing evidence", "\n".join(map(str, evidence)) if evidence else None),
            ("Affected dependencies", incident.get("affected_dependencies")),
        ],
    )
    section(
        "3. AI Agent Investigation",
        [
            ("Findings", "\n".join(map(str, evidence)) if evidence else None),
            ("Relevant event timeline", "\n".join(event_summary) if event_summary else None),
            ("Investigation summary", incident.get("brief") or incident.get("summary") or report.get("summary")),
        ],
    )
    section(
        "4. Self-Healing Attempts",
        [
            ("Actions and results", "\n".join(action_text) if action_text else None),
            ("Verification result", verifier.get("verdict") or ("passed" if verifier.get("passed") is True else "failed" if verifier.get("passed") is False else None)),
        ],
    )
    section(
        "5. Human Intervention Required",
        [
            ("Why intervention is required", incident.get("escalation_reason") or handoff.get("reason") or report.get("summary")),
            ("What remains unresolved", handoff.get("still_broken") or report.get("still_broken")),
            ("Recommended manual actions", next_steps),
        ],
    )
    section(
        "6. System Impact",
        [
            ("Affected services", component_list),
            ("Current recovery status", status),
            ("Verifier details", verifier.get("checks")),
        ],
    )
    section(
        "7. Conclusion",
        [
            ("Current incident condition", report.get("summary") or incident.get("summary")),
            ("Urgency", "Operator action required"),
            ("Recommended next steps", next_steps),
        ],
    )
    return story, generated


def build_incident_pdf(snapshot):
    """Generate an incident-specific, paginated PDF with ReportLab."""
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import (
        Paragraph,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    styles = getSampleStyleSheet()
    styles.add(
        ParagraphStyle(
            "Brand",
            parent=styles["Normal"],
            fontName="Helvetica-Bold",
            fontSize=11,
            textColor=colors.HexColor("#365c78"),
            spaceAfter=4,
        )
    )
    styles.add(
        ParagraphStyle(
            "ReportTitle",
            parent=styles["Title"],
            fontName="Helvetica-Bold",
            fontSize=21,
            leading=26,
            textColor=colors.HexColor("#17212b"),
            alignment=TA_LEFT,
            spaceAfter=10,
        )
    )
    styles.add(
        ParagraphStyle(
            "Heading",
            parent=styles["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=12,
            leading=16,
            textColor=colors.HexColor("#365c78"),
            spaceBefore=8,
            spaceAfter=5,
            keepWithNext=True,
        )
    )
    styles.add(
        ParagraphStyle(
            "Body",
            parent=styles["BodyText"],
            fontName="Helvetica",
            fontSize=9,
            leading=13,
            spaceAfter=4,
            wordWrap="CJK",
        )
    )
    styles.add(
        ParagraphStyle(
            "Label",
            parent=styles["Body"],
            fontName="Helvetica-Bold",
            textColor=colors.HexColor("#475569"),
        )
    )

    incident = snapshot.get("incident") or {}
    safe_id = re.sub(r"[^A-Za-z0-9_.-]+", "_", str(incident.get("id") or "unknown"))
    directory = os.path.join(S.STATE_DIR, "operator-reports", uuid.uuid4().hex)
    os.makedirs(directory, exist_ok=True)
    filename = f"Nirvighnam_Incident_{safe_id}_Audit_Report.pdf"
    path = os.path.join(directory, filename)
    document = SimpleDocTemplate(
        path,
        pagesize=A4,
        rightMargin=18 * mm,
        leftMargin=18 * mm,
        topMargin=17 * mm,
        bottomMargin=18 * mm,
        title=f"Nirvighnam Incident {safe_id} Audit Report",
        author="Nirvighnam",
    )
    story, generated = _report_story(
        snapshot, styles, Table, TableStyle, colors, Spacer, Paragraph
    )

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(colors.HexColor("#d8e0e8"))
        canvas.line(18 * mm, 13 * mm, A4[0] - 18 * mm, 13 * mm)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor("#64748b"))
        canvas.drawString(18 * mm, 8 * mm, "Nirvighnam · Confidential incident report")
        canvas.drawRightString(A4[0] - 18 * mm, 8 * mm, f"Page {doc.page}")
        canvas.restoreState()

    document.build(story, onFirstPage=footer, onLaterPages=footer)
    return path, filename, generated


def _email_config(recipient_override=None):
    host = S.SMTP_HOST or "smtp.gmail.com"
    try:
        port = int(S.SMTP_PORT)
    except (TypeError, ValueError) as exc:
        raise SMTPConfigurationError("SMTP_PORT must be a valid port number.") from exc
    if not 1 <= port <= 65535:
        raise SMTPConfigurationError("SMTP_PORT must be between 1 and 65535.")

    username = S.SMTP_USERNAME
    password = S.SMTP_PASSWORD
    sender = S.SMTP_FROM_EMAIL or username
    recipient = recipient_override or S.OPERATOR_EMAIL
    missing = [
        name
        for name, value in (
            ("SMTP_USERNAME", username),
            ("SMTP_PASSWORD", password),
            ("SMTP_FROM_EMAIL", sender),
            ("OPERATOR_EMAIL", recipient),
        )
        if not value or value.lower().startswith("your-")
    ]
    if missing:
        raise SMTPConfigurationError(
            "SMTP is not configured. Set: " + ", ".join(missing)
        )
    if "@" not in sender or "@" not in recipient:
        raise SMTPConfigurationError("SMTP_FROM_EMAIL and OPERATOR_EMAIL must be email addresses.")
    return host, port, username, password, sender, recipient


def _send_email(delivery, pdf_path, csv_path):
    host, port, username, password, sender, recipient = _email_config(
        delivery.get("recipient_email")
    )
    incident_id = str(delivery["incident_id"]).replace("\r", "_").replace("\n", "_")
    subject = f"URGENT ACTION NEEDED - Nirvighnam Incident Report - {incident_id}"
    reason = _text(delivery.get("trigger_reason"), limit=1000)
    snapshot = delivery.get("snapshot") or {}
    incident = snapshot.get("incident") or {}
    handoff = incident.get("handoff") or {}
    report = incident.get("report") or {}
    diagnosis = _diagnosis(incident)
    details = [
        f"Incident ID: {incident_id}",
        f"Severity: {_text(incident.get('severity'))}",
        f"Affected component: {_text((incident.get('proposal') or {}).get('args', {}).get('service') or incident.get('service'))}",
        f"Detection time (UTC): {_timestamp(incident.get('first_failure') or incident.get('started'))}",
        "Current status: HUMAN INTERVENTION REQUIRED",
        "",
        "Root cause summary:",
        _text(
            diagnosis.get("root_cause")
            or handoff.get("root_cause_hypothesis")
            or report.get("root_cause")
        ),
        "",
        "Actions already performed by Nirvighnam:",
        _text(incident.get("mutations") or incident.get("attempts") or incident.get("actions")),
        "",
        "Why operator intervention is required:",
        reason,
        "",
        "Recommended next action:",
        _text(handoff.get("next_steps_for_operator") or handoff.get("suggested_operator_steps") or report.get("next_steps_for_operator")),
        "",
        "Please review the attached incident audit report and system logs.",
        "Attachments: audit report (PDF) and incident logs (CSV).",
        "",
        "Regards,",
        "Nirvighnam",
        "AI-Powered Self-Healing & Incident Management System",
    ]
    body = "\n".join(details)

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = sender
    message["To"] = recipient
    message.set_content(body)
    message.add_alternative(
        "<html><body><h2>Urgent operator action required</h2>"
        f"<p>Nirvighnam's AI Self-Healing Agent needs your attention for incident "
        f"<b>{html.escape(incident_id)}</b>.</p><pre>{html.escape(body)}</pre>"
        "</body></html>",
        subtype="html",
    )
    with open(pdf_path, "rb") as pdf_file:
        message.add_attachment(
            pdf_file.read(),
            maintype="application",
            subtype="pdf",
            filename=os.path.basename(pdf_path),
        )
    with open(csv_path, "rb") as csv_file:
        message.add_attachment(
            csv_file.read(),
            maintype="text",
            subtype="csv",
            filename=os.path.basename(csv_path),
        )

    with smtplib.SMTP(host, port, timeout=15) as smtp:
        smtp.ehlo()
        smtp.starttls(context=ssl.create_default_context())
        smtp.ehlo()
        smtp.login(username, password)
        refused = smtp.send_message(message)
        if refused:
            raise smtplib.SMTPRecipientsRefused(refused)
    return recipient, subject


class OperatorEscalationService:
    """SQLite-backed outbox; delivery work runs outside the healing thread."""

    def __init__(self, registry):
        self.registry = registry
        self._stop = threading.Event()
        self._worker = None

    def start(self):
        if self._worker and self._worker.is_alive():
            return
        self.registry.fail_interrupted_email_deliveries()
        self._worker = threading.Thread(
            target=self._run,
            name="operator-email-delivery",
            daemon=True,
        )
        self._worker.start()

    def stop(self):
        self._stop.set()
        if self._worker and self._worker.is_alive():
            self._worker.join(timeout=2)

    def enqueue(self, project_id, incident, events, escalation_event_id):
        if incident.get("status") not in ("escalated", "partial"):
            return None
        incident_snapshot = _redact(incident)
        event_snapshot = _redact(events or [])
        handoff = incident_snapshot.get("handoff") or {}
        report = incident_snapshot.get("report") or {}
        reason = (
            handoff.get("reason")
            or incident_snapshot.get("escalation_reason")
            or handoff.get("still_broken")
            or report.get("still_broken")
            or incident_snapshot.get("summary")
            or "Operator intervention required."
        )
        incident_id = str(incident_snapshot["id"])
        safe_id = incident_id.replace("\r", "_").replace("\n", "_")
        delivery, created = self.registry.create_email_delivery(
            {
                "id": uuid.uuid4().hex,
                "project_id": project_id,
                "incident_id": incident_id,
                "escalation_event_id": escalation_event_id,
                "dedupe_key": f"automatic:{project_id}:{incident_id}:{escalation_event_id}",
                "recipient_email": S.OPERATOR_EMAIL,
                "subject": f"URGENT ACTION NEEDED - Nirvighnam Incident Report - {safe_id}",
                "trigger_reason": _text(reason, limit=1000),
                "snapshot": {
                    "project_id": project_id,
                    "incident": incident_snapshot,
                    "events": event_snapshot,
                },
                "attempt_number": 1,
            }
        )
        if created:
            log.info("Queued operator escalation email for incident %s", incident_id)
        return delivery

    def history(self, incident_id, project_id=None):
        return self.registry.email_delivery_history(incident_id, project_id)

    def details(self, incident_id, delivery_id, project_id=None):
        return self.registry.get_email_delivery(
            delivery_id,
            incident_id=incident_id,
            project_id=project_id,
        )

    def resend(self, project_id, incident_id, delivery_id):
        parent = self.registry.get_email_delivery(
            delivery_id,
            incident_id=incident_id,
            project_id=project_id,
            include_internal=True,
        )
        if not parent:
            raise KeyError("email delivery not found")
        if parent["email_status"] in ("PENDING", "PROCESSING"):
            raise ValueError("email delivery is already pending or processing")
        snapshot = parent["snapshot"]
        delivery, _ = self.registry.create_email_delivery(
            {
                "id": uuid.uuid4().hex,
                "project_id": project_id,
                "incident_id": incident_id,
                "escalation_event_id": parent["escalation_event_id"],
                "parent_id": parent["id"],
                "recipient_email": parent["recipient_email"],
                "subject": parent["subject"],
                "trigger_reason": parent["trigger_reason"],
                "snapshot": snapshot,
                "pdf_filename": parent.get("pdf_filename"),
                "csv_filename": parent.get("csv_filename"),
                "pdf_path": parent.get("pdf_path"),
                "csv_path": parent.get("csv_path"),
            }
        )
        return self.registry.get_email_delivery(
            delivery["id"], incident_id=incident_id, project_id=project_id
        )

    def process_pending_once(self):
        delivery = self.registry.claim_pending_email_delivery()
        if not delivery:
            return False
        self._process(delivery)
        return True

    def _run(self):
        while not self._stop.is_set():
            try:
                processed = self.process_pending_once()
            except Exception:
                log.exception("Operator email delivery worker failed to claim a task")
                processed = False
            if not processed:
                self._stop.wait(1)

    def _process(self, delivery):
        delivery_id = delivery["id"]
        try:
            pdf_path, csv_path, pdf_name, csv_name = self._attachments(delivery)
            self.registry.update_email_delivery(
                delivery_id,
                pdf_path=pdf_path,
                csv_path=csv_path,
                pdf_filename=pdf_name,
                csv_filename=csv_name,
            )
        except Exception as exc:
            reason = _text(f"{type(exc).__name__}: {exc}", limit=1000)
            self.registry.update_email_delivery(
                delivery_id,
                email_status="FAILED",
                failure_stage="report_generation",
                failure_reason=reason,
                report_error=reason,
            )
            log.error("Incident report generation failed for %s: %s", delivery["incident_id"], reason)
            return

        try:
            recipient, subject = _send_email(delivery, pdf_path, csv_path)
        except Exception as exc:
            reason = _text(f"{type(exc).__name__}: {exc}", limit=1000)
            self.registry.update_email_delivery(
                delivery_id,
                email_status="FAILED",
                failure_stage="smtp_delivery",
                failure_reason=reason,
                delivery_error=reason,
            )
            log.error("SMTP escalation delivery failed for %s: %s", delivery["incident_id"], reason)
            return

        self.registry.update_email_delivery(
            delivery_id,
            email_status="SENT",
            sent_at=time.time(),
            failure_stage=None,
            failure_reason=None,
            report_error=None,
            delivery_error=None,
        )
        log.info(
            "SMTP accepted operator escalation for incident %s to %s (%s)",
            delivery["incident_id"],
            recipient,
            subject,
        )

    @staticmethod
    def _attachments(delivery):
        pdf_path = delivery.get("pdf_path")
        csv_path = delivery.get("csv_path")
        if pdf_path and csv_path and os.path.isfile(pdf_path) and os.path.isfile(csv_path):
            return (
                pdf_path,
                csv_path,
                delivery.get("pdf_filename") or os.path.basename(pdf_path),
                delivery.get("csv_filename") or os.path.basename(csv_path),
            )

        snapshot = delivery["snapshot"]
        pdf_path, pdf_name, _ = build_incident_pdf(snapshot)
        csv_name = (
            f"Nirvighnam_Incident_{re.sub(r'[^A-Za-z0-9_.-]+', '_', delivery['incident_id'])}_Logs.csv"
        )
        csv_path = os.path.join(os.path.dirname(pdf_path), csv_name)
        with open(csv_path, "wb") as csv_file:
            csv_file.write(build_incident_csv(snapshot))
        return pdf_path, csv_path, pdf_name, csv_name

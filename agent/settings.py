"""All tunables in one place; everything can be overridden from .env."""
import os

E = os.environ.get

AGENT_MODE = E("AGENT_MODE", "autonomous")  # shadow | approval | autonomous

DATABASE_URL_RO = E("DATABASE_URL_RO", "postgresql://agent_ro:agent_ro@db:5432/shop")
REDIS_URL = E("REDIS_URL", "redis://redis:6379/0")
SHOP_URL = E("SHOP_URL", "http://shop:8000")
PROVIDER_URL = E("PROVIDER_URL", "http://provider:9000")
CONFIG_DIR = E("CONFIG_DIR", "/config")
STATE_DIR = E("STATE_DIR", "/state")
PROJECTS_DB_PATH = E("PROJECTS_DB_PATH", os.path.join(STATE_DIR, "projects.db"))

# ---- generic projects (project_control.py)
PROJECT_POLL_S = float(E("PROJECT_POLL_S", "5"))                    # health probe interval
PROJECT_FAIL_THRESHOLD = int(E("PROJECT_FAIL_THRESHOLD", "3"))      # consecutive failed checks that open an incident
PROJECT_INCIDENT_COOLDOWN_S = float(E("PROJECT_INCIDENT_COOLDOWN_S", "600"))  # min gap before auto-reopening
PROJECT_VERIFY_PASSES = int(E("PROJECT_VERIFY_PASSES", "5"))        # consecutive passes needed to call it recovered
PROJECT_VERIFY_TIMEOUT_S = float(E("PROJECT_VERIFY_TIMEOUT_S", "60"))
RESTART_BREAKER_LIMIT = int(E("RESTART_BREAKER_LIMIT", "2"))        # restarts of one service ...
RESTART_BREAKER_WINDOW_S = float(E("RESTART_BREAKER_WINDOW_S", "1800"))  # ... per this window, then the breaker trips
ADMIN_TOKEN = E("NIRVIGHNAM_ADMIN_TOKEN", "").strip()               # if set: required to list/create projects

# The ONLY containers the agent can ever touch.
CONTAINERS = {
    "shop": E("C_SHOP", "tn-shop"),
    "worker": E("C_WORKER", "tn-worker"),
    "provider": E("C_PROVIDER", "tn-provider"),
}

CANARY_INTERVAL_S = float(E("CANARY_INTERVAL_S", "3"))
CANARY_TICKET_TIMEOUT_S = float(E("CANARY_TICKET_TIMEOUT_S", "8"))
FAIL_THRESHOLD = int(E("FAIL_THRESHOLD", "2"))      # consecutive canary failures that open an incident
VERIFY_WINDOW_S = float(E("VERIFY_WINDOW_S", "20"))  # how long recovery must hold (use 60 for a stricter demo)
MAX_STEPS = int(E("MAX_STEPS", "18"))                # LLM turns per incident
MAX_ACTIONS = int(E("MAX_ACTIONS", "3"))             # state-changing actions per incident
APPROVAL_TIMEOUT_S = float(E("APPROVAL_TIMEOUT_S", "180"))
STUCK_HEAD_S = float(E("STUCK_HEAD_S", "10"))         # R4: head job must be observed this long (or a worker restart)
STEP_THROUGH_TIMEOUT_S = float(E("STEP_THROUGH_TIMEOUT_S", "60"))  # step-through mode auto-continues after this
HEAL_MAX_ATTEMPTS = int(E("HEAL_MAX_ATTEMPTS", "3"))   # diagnose -> policy -> act -> verify cycles per incident
ATTEMPT_MAX_TURNS = int(E("ATTEMPT_MAX_TURNS", "8"))   # LLM turns per attempt; then the verifier runs anyway
PENDING_AGE_TRIGGER_S = float(E("PENDING_AGE_TRIGGER_S", "15"))  # symptom trigger: order pending longer than this
WATCH_INTERVAL_S = float(E("WATCH_INTERVAL_S", "2"))   # symptom watcher poll interval (read-only)

LLM_PROVIDER = E("LLM_PROVIDER", "gemini")           # gemini | mock (mock = offline test double)
GEMINI_API_KEY = E("GEMINI_API_KEY", "").strip()
if GEMINI_API_KEY == "REPLACE_ME":                   # untouched placeholder from .env.example = no key
    GEMINI_API_KEY = ""
GEMINI_MODEL = E("GEMINI_MODEL", "") or "gemini-2.5-flash"
OLOSTEP_API_KEY = E("OLOSTEP_API_KEY", "").strip()

# ---- automatic operator escalation email (Gmail SMTP with STARTTLS)
SMTP_HOST = E("SMTP_HOST", "smtp.gmail.com").strip()
SMTP_PORT = E("SMTP_PORT", "587").strip()
SMTP_USERNAME = E("SMTP_USERNAME", "").strip()
SMTP_PASSWORD = E("SMTP_PASSWORD", "")
SMTP_FROM_EMAIL = E("SMTP_FROM_EMAIL", "").strip()
OPERATOR_EMAIL = E("OPERATOR_EMAIL", "rushi.korde07@gmail.com").strip()

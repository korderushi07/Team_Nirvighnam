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

LLM_PROVIDER = E("LLM_PROVIDER", "gemini")           # gemini | mock (mock = offline test double)
GEMINI_API_KEY = E("GEMINI_API_KEY", "").strip()
if GEMINI_API_KEY == "REPLACE_ME":                   # untouched placeholder from .env.example = no key
    GEMINI_API_KEY = ""
GEMINI_MODEL = E("GEMINI_MODEL", "") or "gemini-2.5-flash"

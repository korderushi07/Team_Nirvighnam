"""Operator-editable guardrail settings, persisted in state/guardrails.json.

An operator can switch some policy rules off and tune two limits. Safety-critical rules stay LOCKED:
  R1  scope: the agent may only touch whitelisted services (also enforces project permissions)
  R7  no database writes / privileged DB changes, ever
  R8  the autonomy mode (shadow / approval / autonomous) decides who pulls the trigger
Every change is validated here, so a bad request can never weaken a locked rule or set an unsafe limit.
"""
import json
import os
import threading

import settings as S

LOCKED = ("R1", "R7", "R8")
EDITABLE = ("R0", "R2", "R3", "R4", "R5", "R6")
LIMITS = {"max_actions": (1, 5), "max_restarts": (1, 3)}   # inclusive bounds

_lock = threading.Lock()
_cfg = {"disabled": [], "max_actions": None, "max_restarts": None}   # None = use the built-in default
_loaded = False


def _path():
    return os.path.join(S.STATE_DIR, "guardrails.json")


def _clean(raw):
    """Return a validated config, or raise ValueError. Never lets a locked rule be disabled."""
    if not isinstance(raw, dict):
        raise ValueError("guardrails must be an object")
    disabled = raw.get("disabled", [])
    if not isinstance(disabled, list) or not all(isinstance(r, str) for r in disabled):
        raise ValueError("disabled must be a list of rule ids")
    locked = sorted(set(disabled) & set(LOCKED))
    if locked:
        raise ValueError(f"{', '.join(locked)} {'is' if len(locked) == 1 else 'are'} locked and cannot be disabled")
    unknown = sorted(set(disabled) - set(EDITABLE))
    if unknown:
        raise ValueError(f"unknown rule id(s): {', '.join(unknown)}")
    out = {"disabled": sorted(set(disabled))}
    for key, (lo, hi) in LIMITS.items():
        v = raw.get(key)
        if v is not None and (type(v) is not int or not lo <= v <= hi):
            raise ValueError(f"{key} must be a whole number from {lo} to {hi}")
        out[key] = v
    return out


def _load():
    global _loaded, _cfg
    if _loaded:
        return
    _loaded = True
    try:
        with open(_path(), encoding="utf-8") as f:
            _cfg = _clean(json.load(f))
    except FileNotFoundError:
        pass
    except (OSError, ValueError) as e:   # a corrupt or tampered file falls back to the safe defaults
        print(f"guardrails: ignoring {_path()}: {e}")


def disabled():
    with _lock:
        _load()
        return set(_cfg["disabled"])


def max_actions():
    with _lock:
        _load()
        return _cfg["max_actions"] if _cfg["max_actions"] is not None else S.MAX_ACTIONS


def max_restarts():
    with _lock:
        _load()
        return _cfg["max_restarts"] if _cfg["max_restarts"] is not None else 2


def snapshot():
    """What the dashboard shows and edits."""
    return {"disabled": sorted(disabled()), "max_actions": max_actions(), "max_restarts": max_restarts(),
            "locked": list(LOCKED), "editable": list(EDITABLE),
            "limits": {k: list(v) for k, v in LIMITS.items()}}


def update(raw):
    """Validate, persist and apply. Raises ValueError on a bad request (nothing changes then)."""
    global _cfg
    new = _clean(raw)
    with _lock:
        _load()
        os.makedirs(S.STATE_DIR, exist_ok=True)
        tmp = _path() + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(new, f, indent=2)
        os.replace(tmp, _path())
        _cfg = new
    return snapshot()

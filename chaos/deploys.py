"""Versioned service config + deploy log (a tiny stand-in for 'config in git + CI/CD history').

Layout inside the config dir:
    worker.json                  <- the live config the service reads at start-up
    history/worker.v<N>.json     <- every version ever deployed
    deploys.jsonl                <- one line per deploy (who, when, why)
"""
import glob
import json
import os
import re
import time


def _live(cfg_dir, service):
    return os.path.join(cfg_dir, f"{service}.json")


def _hist_dir(cfg_dir):
    return os.path.join(cfg_dir, "history")


def _log_path(cfg_dir):
    return os.path.join(cfg_dir, "deploys.jsonl")


def current(cfg_dir, service):
    with open(_live(cfg_dir, service)) as f:
        return json.load(f)


def version_numbers(cfg_dir, service):
    nums = []
    for p in glob.glob(os.path.join(_hist_dir(cfg_dir), f"{service}.v*.json")):
        m = re.search(r"\.v(\d+)\.json$", p)
        if m:
            nums.append(int(m.group(1)))
    return sorted(nums)


def get_version(cfg_dir, service, version):
    p = os.path.join(_hist_dir(cfg_dir), f"{service}.v{int(version)}.json")
    if not os.path.exists(p):
        return None
    with open(p) as f:
        return json.load(f)


def _atomic_write(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, path)


def write_version(cfg_dir, service, settings, author, note):
    """Create the next version, make it live, log the deploy. Returns the new version number."""
    nums = version_numbers(cfg_dir, service)
    new_v = (max(nums) if nums else 0) + 1
    data = dict(settings)
    data["version"] = new_v
    os.makedirs(_hist_dir(cfg_dir), exist_ok=True)
    _atomic_write(os.path.join(_hist_dir(cfg_dir), f"{service}.v{new_v}.json"), data)
    _atomic_write(_live(cfg_dir, service), data)
    with open(_log_path(cfg_dir), "a") as f:
        f.write(json.dumps({"ts": time.time(), "service": service, "version": new_v,
                            "author": author, "note": note}) + "\n")
    return new_v


def recent_deploys(cfg_dir, n=5):
    p = _log_path(cfg_dir)
    if not os.path.exists(p):
        return []
    with open(p) as f:
        lines = [ln for ln in f.read().splitlines() if ln.strip()]
    return [json.loads(ln) for ln in lines[-n:]]


def diff(old, new):
    keys = sorted(set(old) | set(new))
    return {k: [old.get(k), new.get(k)] for k in keys if old.get(k) != new.get(k) and k != "version"}


def reset_to_initial(cfg_dir, service):
    """Used only by the chaos/reset tool: back to version 1 and a clean deploy log."""
    v1 = get_version(cfg_dir, service, 1)
    for p in glob.glob(os.path.join(_hist_dir(cfg_dir), f"{service}.v*.json")):
        if not p.endswith(".v1.json"):
            os.remove(p)
    _atomic_write(_live(cfg_dir, service), v1)
    with open(_log_path(cfg_dir), "w") as f:
        f.write(json.dumps({"ts": 0, "service": service, "version": 1, "author": "ci",
                            "note": "initial release"}) + "\n")

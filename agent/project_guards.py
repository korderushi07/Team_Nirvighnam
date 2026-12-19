"""Hard safety guards for generic (non-TicketNest) projects.

These are plain-code checks that run regardless of what the LLM says:
  * probe_url_problem()   - SSRF guard for user-supplied health URLs
  * is_protected()        - Nirvighnam's own containers can never be restarted by a project
  * RestartBreaker        - per-project circuit breaker that stops restart loops
"""
import ipaddress
import os
import socket
import threading
import time
from urllib.parse import urlparse

E = os.environ.get


def _csv(value):
    return {item.strip().lower() for item in (value or "").split(",") if item.strip()}


# Hostnames that belong to the platform itself (compose service names and container names).
# A project's health URL may never point at them.
BLOCKED_HOSTS = {
    "localhost", "agent", "dashboard", "chaos", "db", "redis", "shop", "worker", "provider",
    "tn-agent", "tn-dashboard", "tn-chaos", "tn-db", "tn-redis", "tn-shop", "tn-worker", "tn-provider",
    "metadata", "metadata.google.internal", "instance-data",
} | _csv(E("PROJECT_BLOCKED_HOSTS"))
# Ports that are never HTTP health endpoints but are dangerous to poke (Docker API, databases, caches).
BLOCKED_PORTS = {2375, 2376, 2377, 5432, 3306, 6379, 11211, 27017, 9200} | {
    int(p) for p in _csv(E("PROJECT_BLOCKED_PORTS")) if p.isdigit()
}
# Containers whose compose project / name marks them as part of the platform.
PROTECTED_COMPOSE_PROJECTS = _csv(E("PROTECTED_COMPOSE_PROJECTS", "ticketnest"))
PROTECTED_NAME_PREFIXES = tuple(_csv(E("PROTECTED_NAME_PREFIXES", "tn-")))

_ip_cache = {"at": 0.0, "ips": frozenset()}
_ip_lock = threading.Lock()


def _resolve(host):
    try:
        return {ipaddress.ip_address(info[4][0].split("%")[0])
                for info in socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)}
    except (OSError, ValueError, UnicodeError):
        return set()


def _platform_ips():
    """IPs of the platform's own services as seen from the agent (cached for 60 s)."""
    with _ip_lock:
        if time.monotonic() - _ip_cache["at"] < 60:
            return _ip_cache["ips"]
    ips = set()
    for host in BLOCKED_HOSTS - {"localhost"}:
        if "." not in host or host.endswith(".internal"):
            ips |= _resolve(host)
    with _ip_lock:
        _ip_cache.update(at=time.monotonic(), ips=frozenset(ips))
    return frozenset(ips)


def _bad_ip(ip):
    return (ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified
            or ip.is_reserved or (ip.version == 6 and ip.ipv4_mapped is not None and _bad_ip(ip.ipv4_mapped)))


def probe_url_problem(url, resolve=True):
    """Return a reason string if the URL must not be probed, else None. Called at registration AND on
    every probe (DNS can change between the two)."""
    if not isinstance(url, str) or len(url) > 2048:
        return "health URL must be a string of at most 2048 characters"
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https"):
        return "health URL must use http or https"
    if parsed.username or parsed.password:
        return "health URL must not contain credentials"
    if parsed.fragment:
        return "health URL must not contain a fragment"
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return "health URL needs a host"
    try:
        port = parsed.port
    except ValueError:
        return "health URL has an invalid port"
    if host in BLOCKED_HOSTS or host.startswith(PROTECTED_NAME_PREFIXES):
        return f"host {host!r} belongs to the Nirvighnam platform and cannot be probed"
    if port in BLOCKED_PORTS:
        return f"port {port} is reserved for infrastructure (Docker API / database / cache) and cannot be probed"
    try:
        literal = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        literal = None
    if literal is not None and _bad_ip(literal):
        return f"address {literal} is loopback, link-local, metadata or reserved"
    if resolve:
        resolved = {literal} if literal is not None else _resolve(host)
        bad = [str(ip) for ip in resolved if _bad_ip(ip)]
        if bad:
            return f"host {host!r} resolves to a blocked address ({', '.join(bad)})"
        if resolved & _platform_ips():
            return f"host {host!r} resolves to a Nirvighnam platform service"
    return None


def is_protected(container):
    """True for containers that belong to the platform itself; generic projects can never touch them."""
    labels = getattr(container, "labels", None) or {}
    compose = (labels.get("com.docker.compose.project") or "").lower()
    name = (getattr(container, "name", "") or "").lower().lstrip("/")
    return compose in PROTECTED_COMPOSE_PROJECTS or name.startswith(PROTECTED_NAME_PREFIXES)


class RestartBreaker:
    """At most `limit` restarts of one service per `window_s`. Exceeding it trips the breaker for the
    whole project: every further restart is refused until an operator resets it."""

    def __init__(self, registry, limit, window_s):
        self.registry = registry
        self.limit = limit
        self.window_s = window_s
        self._lock = threading.Lock()

    def problem(self, project_id, service):
        """Reason a restart must be refused, or None. Trips the breaker when the budget is exhausted."""
        with self._lock:
            project = self.registry.get(project_id) or {}
            breaker = project.get("restart_breaker") or {}
            if breaker.get("tripped"):
                return (f"restart circuit breaker is open since {time.strftime('%H:%M:%S', time.localtime(breaker['at']))}"
                        f" ({breaker.get('reason')}); an operator must reset it")
            now = time.time()
            recent = [item for item in project.get("restart_log", [])
                      if item.get("service") == service and now - item.get("ts", 0) < self.window_s]
            if len(recent) >= self.limit:
                reason = (f"{service} was already restarted {len(recent)} time(s) in the last "
                          f"{int(self.window_s // 60)} min; restarting is not fixing it")
                self.registry.update(project_id, restart_breaker={
                    "tripped": True, "service": service, "at": now, "reason": reason,
                })
                self.registry.add_event(project_id, "policy", "Restart circuit breaker tripped", {
                    "service": service, "reason": reason,
                })
                return reason
            return None

    def record(self, project_id, service):
        with self._lock:
            project = self.registry.get(project_id) or {}
            now = time.time()
            log = [item for item in project.get("restart_log", []) if now - item.get("ts", 0) < self.window_s]
            log.append({"service": service, "ts": now})
            self.registry.update(project_id, restart_log=log[-50:])

    def reset(self, project_id):
        with self._lock:
            self.registry.update(project_id, restart_breaker=None, restart_log=[])
            self.registry.add_event(project_id, "policy", "Restart circuit breaker reset by operator", None)

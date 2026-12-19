"""Thin wrapper over Docker so the rest of the code never calls Docker directly.

Only the three app services are reachable through this wrapper. (Tests plug in a local
look-alike with the same methods.)
"""
import docker


class DockerInfra:
    def __init__(self, names: dict):
        # names: {"shop": "tn-shop", "worker": "tn-worker", "provider": "tn-provider"}
        self.names = names
        self.client = docker.from_env()

    def _c(self, svc):
        return self.client.containers.get(self.names[svc])

    def status(self) -> dict:
        out = {}
        for svc in self.names:
            try:
                c = self._c(svc)
                c.reload()
                out[svc] = {
                    "state": c.status,  # running | paused | restarting | exited
                    "restarts": c.attrs.get("RestartCount", 0),
                    "started_at": c.attrs["State"].get("StartedAt"),
                    "exit_code": c.attrs["State"].get("ExitCode"),
                }
            except Exception as e:  # noqa: BLE001
                out[svc] = {"state": "unknown", "error": str(e)[:120]}
        return out

    def logs(self, svc, tail=40, since=None) -> str:
        kw = {"since": int(since)} if since else {}
        return self._c(svc).logs(tail=tail, **kw).decode("utf-8", "replace")

    def restart(self, svc) -> None:
        self._c(svc).restart(timeout=5)

    def pause(self, svc) -> None:
        self._c(svc).pause()

    def unpause(self, svc) -> None:
        self._c(svc).unpause()

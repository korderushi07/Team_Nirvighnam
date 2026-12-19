"""Local-only Docker connector. Containers are selected exclusively by project labels."""
from project_guards import is_protected

PROJECT_LABEL = "com.nirvighnam.project_id"
SERVICE_LABEL = "com.nirvighnam.service_name"


class LocalDockerConnector:
    def __init__(self, client=None):
        if client is None:
            import docker

            client = docker.from_env()
        self.client = client

    def test_connection(self):
        if not self.client.ping():
            raise RuntimeError("Docker Engine did not respond to ping")
        return {"connected": True, "engine_version": self.client.version().get("Version")}

    def _project_containers(self, project_id):
        containers = self.client.containers.list(
            all=True,
            filters={"label": f"{PROJECT_LABEL}={project_id}"},
        )
        return [
            container for container in containers
            if container.labels.get(PROJECT_LABEL) == project_id
            and container.labels.get(SERVICE_LABEL)
            and (project_id == "ticketnest" or not is_protected(container))
        ]

    @staticmethod
    def _describe(container):
        state = container.attrs.get("State", {})
        health = state.get("Health", {}).get("Status", "none")
        return {
            "service": container.labels[SERVICE_LABEL],
            "container_id": container.id[:12],
            "container_name": container.name,
            "state": container.status,
            "health": health,
            "restarts": container.attrs.get("RestartCount", 0),
            "exit_code": state.get("ExitCode"),
            "started_at": state.get("StartedAt"),
            "compose_project": container.labels.get("com.docker.compose.project"),
        }

    def discover(self, project_id):
        output = [self._describe(c) for c in self._project_containers(project_id)]
        return sorted(output, key=lambda item: item["service"])

    def _container(self, project, service):
        project_id = project["project_id"]
        allowed = {item["service"] for item in project.get("discovered_services", [])}
        if service not in allowed:
            raise PermissionError(f"service {service!r} is not discovered for project {project_id}")
        matches = [
            container for container in self._project_containers(project_id)
            if container.labels.get(SERVICE_LABEL) == service
        ]
        if len(matches) != 1:
            raise RuntimeError(f"expected exactly one labeled container for {project_id}/{service}; found {len(matches)}")
        container = matches[0]
        pinned = next((item.get("compose_project") for item in project.get("discovered_services", [])
                       if item["service"] == service), None)
        if pinned and container.labels.get("com.docker.compose.project") != pinned:
            raise PermissionError(f"{service!r} now belongs to a different compose project than at discovery; "
                                  "re-run discovery before acting on it")
        container.reload()
        return container

    def inspect(self, project, service):
        return self._describe(self._container(project, service))

    def logs(self, project, service, tail=80):
        container = self._container(project, service)
        return container.logs(tail=max(1, min(int(tail), 200)), timestamps=True).decode("utf-8", "replace")[-8000:]

    def restart(self, project, service):
        if service not in project.get("service_whitelist", []):
            raise PermissionError(f"service {service!r} is not in this project's restart allowlist")
        if not project.get("healing_permissions", {}).get("restart_service"):
            raise PermissionError("restart_service permission is not enabled for this project")
        container = self._container(project, service)
        if is_protected(container):
            raise PermissionError(f"{container.name} is a Nirvighnam platform container and can never be restarted "
                                  "by a project")
        container.restart(timeout=5)
        container.reload()
        return {"ok": True, "service": service, "container_id": container.id[:12], "state": container.status}

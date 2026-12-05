"""``EmulatedContainers``: the container part of ``DockerEmulator``.

It answers the argv of the container calls of the ``cli`` driver per ``DOCKER_HOST``, with the
output formats and the error texts of the ``docker`` CLI.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass, field

from launchwright.gpu_image.drivers.docker.cli import RunResult

SERVER_VERSION = "28.0.0"


@dataclass
class EmulatedContainer:
    id: str
    name: str
    image: str
    state: str
    labels: dict[str, str] = field(default_factory=dict)
    #: The env values that reached the container through the env of the docker process.
    env: dict[str, str] = field(default_factory=dict)


@dataclass
class _RunArgs:
    name: str = ""
    labels: dict[str, str] = field(default_factory=dict)
    env_names: list[str] = field(default_factory=list)
    image: str = ""


class EmulatedContainers:
    """Containers per docker host (None is the local daemon) and the registry logins."""

    def __init__(self) -> None:
        self.hosts: dict[str | None, list[EmulatedContainer]] = {}
        self.logins: list[tuple[str | None, str, str]] = []
        self._ticks = 0

    def answer(
        self, args: list[str], env: Mapping[str, str] | None, stdin: bytes | None
    ) -> RunResult | None:
        """The answer to one container command, or None when ``args`` is no container command."""
        host = (env or {}).get("DOCKER_HOST")
        match args:
            case ["run", "--detach", *rest]:
                return self._run(host, rest, env or {})
            case ["ps", "--all", "--no-trunc", "--filter", label, "--format", "{{json .}}"]:
                return self._ps(host, label.removeprefix("label="))
            case ["rm", "--force", container_id]:
                return self._rm(host, container_id)
            case ["logs", "--tail", tail, container_id]:
                found = self._find(host, container_id)
                if found is None:
                    return _fail(f"Error response from daemon: No such container: {container_id}")
                return RunResult(0, f"{found.name} tail {int(tail)}\n".encode(), b"")
            case ["version", "--format", "{{.Server.Version}}"]:
                return RunResult(0, f"{SERVER_VERSION}\n".encode(), b"")
            case ["login", server, "--username", username, "--password-stdin"]:
                if not stdin:
                    return _fail("Error: Cannot perform an interactive login from a non TTY device")
                self.logins.append((host, server, username))
                return RunResult(0, b"Login Succeeded\n", b"")
        return None

    def _run(self, host: str | None, rest: list[str], env: Mapping[str, str]) -> RunResult:
        parsed = _parse_run(rest)
        if parsed is None:
            return RunResult(125, b"", b"docker: bad run arguments\n")
        if any(c.name == parsed.name for c in self.hosts.get(host, [])):
            return _fail(f'docker: Error response from daemon: Conflict. "{parsed.name}" in use.')
        self._ticks += 1
        container_id = hashlib.sha256(f"{host}\n{self._ticks}".encode()).hexdigest()
        values = {name: env[name] for name in parsed.env_names if name in env}
        container = EmulatedContainer(
            container_id, parsed.name, parsed.image, "running", parsed.labels, values
        )
        self.hosts.setdefault(host, []).append(container)
        return RunResult(0, f"{container_id}\n".encode(), b"")

    def _ps(self, host: str | None, label: str) -> RunResult:
        lines = [
            json.dumps(
                {
                    "ID": c.id,
                    "Names": c.name,
                    "Image": c.image,
                    "State": c.state,
                    "Labels": ",".join(f"{k}={v}" for k, v in sorted(c.labels.items())),
                }
            )
            for c in self.hosts.get(host, [])
            if label in c.labels
        ]
        return RunResult(0, "".join(f"{line}\n" for line in lines).encode(), b"")

    def _rm(self, host: str | None, container_id: str) -> RunResult:
        found = self._find(host, container_id)
        if found is None:
            return _fail(f"Error response from daemon: No such container: {container_id}")
        self.hosts[host].remove(found)
        return RunResult(0, f"{container_id}\n".encode(), b"")

    def _find(self, host: str | None, container_id: str) -> EmulatedContainer | None:
        return next(
            (c for c in self.hosts.get(host, []) if c.id.startswith(container_id)), None
        )


def _parse_run(rest: list[str]) -> _RunArgs | None:
    """The flags of ``docker run --detach`` up to ``--entrypoint``, then the image."""
    parsed = _RunArgs()
    index = 0
    while index < len(rest) - 1:
        flag, value = rest[index], rest[index + 1]
        index += 2
        if flag == "--name":
            parsed.name = value
        elif flag == "--label":
            key, _, text = value.partition("=")
            parsed.labels[key] = text
        elif flag == "--env":
            parsed.env_names.append(value)
        elif flag == "--entrypoint":
            parsed.image = rest[index] if index < len(rest) else ""
            break
        elif flag not in ("--gpus", "--volume", "--network"):
            return None
    return parsed if parsed.name and parsed.image else None


def _fail(text: str) -> RunResult:
    return RunResult(1, b"", f"{text}\n".encode())

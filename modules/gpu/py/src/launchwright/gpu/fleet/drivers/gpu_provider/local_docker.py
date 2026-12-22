"""Owned GPU machines that run the image with ``docker run --gpus``, through the ``DockerClient``
driver kind of ``gpu-image``.

Config ``hosts`` lists one entry per GPU
slot. A slot serves a shape when its VRAM and GPU count meet the shape and no container of the
fleet runs on it. Owned hardware costs nothing per hour. The env policy is ``trusted``. A slot
with ``network = "host"`` runs its container on the host network, so the container reaches a
broker on the loopback of that machine.

A machine id is ``<host name>/<container id>``.
"""

from __future__ import annotations

import builtins
import os
import re
from collections.abc import Callable, Mapping
from typing import Any

from launchwright.gpu_image import CliDockerClient, Container, DockerClient, Network, RunSpec
from launchwright.kernel import BaseDriver
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from ....services.errors import NO_OFFER, gpu_error
from .contract import (
    GPU_PROVIDER_SPEC_VERSION,
    LOGS,
    REGISTRY_AUTH,
    EnvPolicy,
    Machine,
    MachineState,
    Offer,
    Quote,
    RegistryAuth,
    Shape,
    quote_of,
    reap_dead_machines,
    under_cap,
)
from .runpod import RegistryLogin

LABEL = "lw.label"
HOST_LABEL = "lw.host"
STATES: Mapping[str, MachineState] = {
    "running": "running",
    "created": "starting",
    "restarting": "starting",
    "paused": "stopped",
    "exited": "dead",
    "dead": "dead",
}
_CONTAINER = re.compile(r"^[0-9a-f]{12,64}$")


class LocalHost(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    name: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,40}$")
    docker_host: str | None = Field(
        default=None, pattern=r"^(ssh://[A-Za-z0-9._-]+@[A-Za-z0-9.-]+(:[0-9]{1,5})?|unix:///.+)$"
    )
    gpus: str = Field(default="all", pattern=r"^(all|[0-9]{1,2}|device=[0-9]{1,2}(,[0-9]{1,2})*)$")
    vram_gb: int = Field(ge=1, le=2000)
    gpu_count: int = Field(default=1, ge=1, le=16)
    gpu_name: str = "local"
    #: Read-only volumes, for example ``/srv/weights:/weights:ro``.
    volumes: list[str] = []
    network: Network = "bridge"


class LocalDockerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    hosts: list[LocalHost] = Field(min_length=1)
    currency: str = Field(default="USD", pattern=r"^[A-Z]{3}$")
    registry: RegistryLogin | None = None


def default_client() -> DockerClient:
    """The ``cli`` docker driver with only ``PATH`` and ``HOME`` in the env of each call."""
    return CliDockerClient(env={"PATH": os.defpath, "HOME": "/tmp"})


class LocalDockerGpuProvider(BaseDriver):
    """GPU slots on owned machines."""

    def __init__(
        self,
        cfg: Mapping[str, Any],
        *,
        docker: DockerClient | Callable[[], DockerClient] | None = None,
    ) -> None:
        super().__init__("local-docker", GPU_PROVIDER_SPEC_VERSION, [LOGS, REGISTRY_AUTH])
        self.config = LocalDockerConfig.model_validate(dict(cfg))
        self.hosts = {h.name: h for h in self.config.hosts}
        if len(self.hosts) != len(self.config.hosts):
            raise ValueError("local-docker host names must be unique")
        made = docker() if callable(docker) else docker
        self.docker: DockerClient = made if made is not None else default_client()

    def env_policy(self) -> EnvPolicy:
        return "trusted"

    def key_check(self) -> None:
        for host in self.hosts.values():
            self.docker.version(host=host.docker_host)

    def _containers(self, host: LocalHost) -> list[Container]:
        return self.docker.ps(LABEL, host=host.docker_host)

    def offers(self, shape: Shape) -> builtins.list[Offer]:
        found = [
            Offer(
                self.name,
                host.name,
                0,
                self.config.currency,
                gpu_name=host.gpu_name,
                vram_gb=host.vram_gb,
            )
            for host in self.hosts.values()
            if host.vram_gb >= shape.vram_gb
            and host.gpu_count >= shape.gpus
            and not any(c.state == "running" for c in self._containers(host))
        ]
        return under_cap(found, shape)

    def quote(self, shape: Shape) -> Quote | None:
        return quote_of(self.name, shape, self.offers(shape))

    def create(
        self,
        shape: Shape,
        image: str,
        env: Mapping[str, str],
        public_key: str | None,
        *,
        label: str,
        offer: Offer | None = None,
    ) -> Machine:
        chosen = offer or next(iter(self.offers(shape)), None)
        host = self.hosts.get(chosen.offer_id) if chosen else None
        if chosen is None or host is None:
            raise gpu_error(
                NO_OFFER,
                f"local-docker has no free slot for shape {shape.name}",
                provider=self.name,
            )
        host_env = dict(env)
        if public_key:
            host_env["PUBLIC_KEY"] = public_key
        spec = RunSpec(
            image=image,
            name=label,
            command=shape.command,
            gpus=host.gpus,
            labels={LABEL: label, HOST_LABEL: host.name},
            env=host_env,
            volumes=tuple(host.volumes),
            network=host.network,
        )
        if self.config.registry is not None:
            self.registry_auth()
        container = self.docker.run(spec, host=host.docker_host)
        if not _CONTAINER.match(container):
            raise gpu_error(
                "gpu.provider.bad_reply",
                "docker run printed no container id",
                provider=self.name,
                uncertain=True,
            )
        return Machine(
            f"{host.name}/{container}",
            label,
            "running",
            self.name,
            0,
            self.config.currency,
            "running",
        )

    def _split(self, machine_id: str) -> tuple[LocalHost, str] | None:
        name, _, container = machine_id.partition("/")
        host = self.hosts.get(name)
        if host is None or not _CONTAINER.match(container):
            return None
        return host, container

    def _machine(self, host: LocalHost, c: Container) -> Machine:
        return Machine(
            f"{host.name}/{c.id}",
            c.labels.get(LABEL, ""),
            STATES.get(c.state, "unknown"),
            self.name,
            0,
            self.config.currency,
            c.state,
        )

    def status(self, machine_id: str) -> Machine | None:
        split = self._split(machine_id)
        if split is None:
            return None
        host, container = split
        found = next((c for c in self._containers(host) if c.id.startswith(container)), None)
        return None if found is None else self._machine(host, found)

    def list(self, label_prefix: str) -> builtins.list[Machine]:
        machines = [
            self._machine(host, c) for host in self.hosts.values() for c in self._containers(host)
        ]
        return [m for m in machines if m.label.startswith(label_prefix)]

    def destroy(self, machine_id: str) -> None:
        split = self._split(machine_id)
        if split is not None:
            self.docker.rm(split[1], host=split[0].docker_host)

    def reap_dead(self, label_prefix: str) -> builtins.list[Machine]:
        return reap_dead_machines(self, label_prefix)

    def logs(self, machine_id: str, tail: int = 100) -> str:
        split = self._split(machine_id)
        if split is None:
            return ""
        return self.docker.logs(split[1], tail, host=split[0].docker_host)

    def registry_auth(self) -> RegistryAuth:
        login = self.config.registry
        if login is None:
            return RegistryAuth(self.name, None, False)
        for host in self.hosts.values():
            self.docker.login(
                login.server, login.username, login.password, host=host.docker_host
            )
        return RegistryAuth(self.name, login.server, False)

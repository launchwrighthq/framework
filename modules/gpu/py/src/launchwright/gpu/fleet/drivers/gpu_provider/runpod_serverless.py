"""RunPod serverless: one endpoint per ``create``, which scales its own workers.

A ``Machine`` is an endpoint of REST v2 ``/serverless``. ``create`` makes the endpoint with the
image in its body, so no template is left behind; ``destroy`` deletes it. An endpoint takes GPU
pools, not GPU types: the driver offers a type only when ``GET /catalog/gpus`` names its pool, and
excludes the other types of that pool, so the endpoint runs on the offered type only. The price is
the GraphQL price of the GPU type, as for pods. An endpoint does not die, so ``reap_dead`` ends
nothing. RunPod keeps no log stream of an endpoint here, so the driver lacks ``logs``.
"""

from __future__ import annotations

import builtins
from collections.abc import Mapping
from typing import Any, ClassVar
from urllib.parse import quote

import httpx
from launchwright.kernel import LaunchwrightError
from pydantic import ConfigDict, Field

from ....services.errors import BAD_REPLY, NO_OFFER, UNSUPPORTED, gpu_error
from ...services.http import send, status_of
from .contract import (
    REGISTRY_AUTH,
    SERVERLESS,
    EnvPolicy,
    HostKeys,
    Machine,
    Offer,
    Shape,
)
from .runpod import RunpodConfig, RunpodGpuProvider


class ServerlessConfig(RunpodConfig):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    workers_max: int = Field(default=1, ge=1, le=100, alias="workersMax")
    idle_timeout_seconds: int = Field(default=5, ge=1, le=3600, alias="idleTimeoutSeconds")
    execution_timeout_seconds: int = Field(default=600, ge=1, alias="executionTimeoutSeconds")
    flashboot: bool = True


class RunpodServerlessGpuProvider(RunpodGpuProvider):
    """RunPod serverless endpoints."""

    driver_name = "runpod-serverless"
    host_keys: ClassVar[HostKeys | None] = None
    """A serverless worker runs no host watchdog."""

    def env_policy(self) -> EnvPolicy:
        """Untrusted: a serverless worker may run on community cloud.

        So it gets only the broker env.
        """
        return "untrusted"

    def __init__(
        self, cfg: Mapping[str, Any], *, transport: httpx.BaseTransport | None = None
    ) -> None:
        parsed = ServerlessConfig.model_validate(dict(cfg))
        base = parsed.model_dump(by_alias=True, include=set(RunpodConfig.model_fields))
        super().__init__(base, transport=transport)
        self.serverless = parsed
        self.capabilities = frozenset({SERVERLESS, REGISTRY_AUTH})

    def key_check(self) -> None:
        send(self._rest, "GET", "/serverless", "RunPod key check", provider=self.name)

    def _pools(self) -> dict[str, str]:
        """The serverless pool of each GPU type. A type in no pool is absent."""
        data = self._send("GET", "/catalog/gpus", "RunPod GPU catalog")
        rows = data.get("gpus") if isinstance(data, dict) else None
        if not isinstance(rows, builtins.list):
            raise gpu_error(BAD_REPLY, "RunPod GPU catalog named no gpus", provider=self.name)
        return {
            str(r["id"]): str(r["pool"])
            for r in rows
            if isinstance(r, dict) and r.get("id") and r.get("pool")
        }

    def offers(self, shape: Shape) -> builtins.list[Offer]:
        offers = super().offers(shape)
        if not offers:
            return offers
        pools = self._pools()
        return [o for o in offers if o.offer_id in pools]

    def endpoint_body(
        self,
        shape: Shape,
        image: str,
        env: Mapping[str, str],
        label: str,
        pool: str,
        excluded: builtins.list[str],
    ) -> dict[str, Any]:
        gpu: dict[str, Any] = {"pools": [pool], "count": shape.gpus}
        if excluded:
            gpu["excludedTypes"] = excluded
        if shape.cuda_versions:
            gpu["allowedCudaVersions"] = list(shape.cuda_versions)
        body: dict[str, Any] = {
            "name": label,
            "type": "QUEUE",
            "image": image,
            "disk": shape.disk_gb,
            "env": dict(env),
            "ports": [],
            "entrypoint": ["/bin/bash", "-c", shape.command],
            "cmd": [],
            "gpu": gpu,
            "workers": {
                "min": 0,
                "max": self.serverless.workers_max,
                "idleTimeout": self.serverless.idle_timeout_seconds,
            },
            "scaling": {"type": "QUEUE_DELAY", "queueDelay": 4},
            "timeout": self.serverless.execution_timeout_seconds * 1000,
            "flashboot": "FLASHBOOT" if self.serverless.flashboot else "OFF",
        }
        registry = self.config.registry
        if registry is not None and image.startswith(registry.server.rstrip("/") + "/"):
            body["registry"] = self.registry_auth().ref
        return body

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
        if chosen is None:
            raise gpu_error(
                NO_OFFER,
                f"RunPod serverless has no offer for shape {shape.name}",
                provider=self.name,
            )
        pools = self._pools()
        pool = pools.get(chosen.offer_id)
        if pool is None:
            raise gpu_error(
                NO_OFFER,
                f"RunPod serverless has no pool for GPU type {chosen.offer_id}",
                provider=self.name,
            )
        excluded = sorted(t for t, p in pools.items() if p == pool and t != chosen.offer_id)
        endpoint = self._send(
            "POST",
            "/serverless",
            "RunPod serverless endpoint",
            json=self.endpoint_body(shape, image, env, label, pool, excluded),
        )
        if not isinstance(endpoint, dict) or not endpoint.get("id"):
            raise gpu_error(
                BAD_REPLY,
                "RunPod made an endpoint and named no id",
                provider=self.name,
                uncertain=True,
            )
        return Machine(
            str(endpoint["id"]), label, "running", self.name, chosen.price_minor, "USD", "READY"
        )

    def _endpoint(self, row: Mapping[str, Any]) -> Machine:
        return Machine(
            id=str(row.get("id")),
            label=str(row.get("name") or ""),
            state="running",
            provider=self.name,
            raw_state="READY",
        )

    def status(self, machine_id: str) -> Machine | None:
        try:
            row = self._send("GET", f"/serverless/{quote(machine_id, safe='')}", "RunPod endpoint")
        except LaunchwrightError as error:
            if status_of(error) == 404:
                return None
            raise
        return self._endpoint(row) if isinstance(row, dict) and row.get("id") else None

    def list(self, label_prefix: str) -> builtins.list[Machine]:
        rows = self._paged("/serverless", "endpoints", "RunPod endpoints")
        machines = [self._endpoint(r) for r in rows]
        return [m for m in machines if m.label.startswith(label_prefix)]

    def destroy(self, machine_id: str) -> None:
        try:
            send(
                self._rest,
                "DELETE",
                f"/serverless/{quote(machine_id, safe='')}",
                "RunPod endpoint delete",
                provider=self.name,
            )
        except LaunchwrightError as error:
            if status_of(error) != 404:
                raise

    def reap_dead(self, label_prefix: str) -> builtins.list[Machine]:
        return []

    def logs(self, machine_id: str, tail: int = 100) -> str:
        raise gpu_error(UNSUPPORTED, "RunPod serverless has no log stream", provider=self.name)

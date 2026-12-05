"""The readiness probe of a replica and the backoff of its restarts.

A service with ``readyUrl`` is ready once the URL answers 2xx. A replica that gives no answer
within ``readySeconds`` of its start, or a ready replica that fails ``probeFailures`` probes in a
row, is killed and spawned again. A service without ``readyUrl`` is ready when it starts.

A restart waits ``restart_delay``: the first restart runs at once, then the wait doubles from
``backoffSeconds`` up to ``backoffMaxSeconds``. A replica that stayed ready for
``stableSeconds`` starts again from the first restart. After ``maxRestarts`` restarts the replica
stays down until the agent starts again, and the tick reports it in ``failed``.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Protocol

import httpx
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

log = logging.getLogger("launchwright.gpu.agent")

PROBE_TIMEOUT_SECONDS = 5.0


class RestartPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    backoff_seconds: float = Field(default=5.0, ge=0)
    backoff_max_seconds: float = Field(default=300.0, ge=0)
    max_restarts: int = Field(default=5, ge=0)
    stable_seconds: float = Field(default=600.0, gt=0)


def restart_delay(restarts: int, policy: RestartPolicy) -> float:
    """The wait before restart number ``restarts`` (1 is the first restart)."""
    if restarts <= 1:
        return 0.0
    return min(policy.backoff_max_seconds, policy.backoff_seconds * 2.0 ** (restarts - 2))


@dataclass(frozen=True)
class Waiting:
    """A replica that waits for its restart: its restart number and the time it may start."""

    restarts: int
    at: float


class Probe(Protocol):
    async def __call__(self, url: str) -> bool:
        """True when ``url`` answers 2xx now."""
        ...


class HttpProbe:
    """A GET with a short timeout. No answer, or a status that is not 2xx, is not ready."""

    def __init__(self, timeout: float = PROBE_TIMEOUT_SECONDS) -> None:
        self.timeout = timeout

    async def __call__(self, url: str) -> bool:
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                response = await client.get(url)
        except httpx.HTTPError as error:
            log.debug("readiness probe got no answer", extra={"error": type(error).__name__})
            return False
        return 200 <= response.status_code < 300

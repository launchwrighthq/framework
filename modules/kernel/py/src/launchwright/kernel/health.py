"""The health checks of an app, as ``HealthRegistry`` of the TS kernel ``health.mts``."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from .services.text import message_of


@dataclass(frozen=True)
class HealthResult:
    ok: bool
    detail: str | None = None


type HealthCheck = Callable[[], Awaitable[HealthResult]]


class HealthRegistry:
    """Named checks. A provider adds one in ``register`` through ``BootContext.health``.
    ``make_container`` provides the registry at APP scope."""

    def __init__(self) -> None:
        self._checks: dict[str, HealthCheck] = {}

    def register(self, name: str, check: HealthCheck) -> None:
        """Add ``check`` as ``name``. A second check of one name replaces the first."""
        self._checks[name] = check

    async def run(self) -> dict[str, HealthResult]:
        """Run every check at once. A check that raises reports ``ok=False`` with its message."""
        names = list(self._checks)
        results = await asyncio.gather(*(_run_one(self._checks[n]) for n in names))
        return dict(zip(names, results, strict=True))


async def _run_one(check: HealthCheck) -> HealthResult:
    try:
        return await check()
    except Exception as error:  # noqa: BLE001 - a raising check is a failed result
        return HealthResult(ok=False, detail=message_of(error))

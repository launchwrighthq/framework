"""``sync``: the list of each inventory profile into ``proxy.exits``. The steps are
those of the TS ``ExitSync``. Python has no schedule; the TS ``proxy.sync`` interval runs it."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Literal

from launchwright.kernel import Clock, LaunchwrightError
from launchwright.proxy.drivers.proxy.contract import Proxy, fault_of
from launchwright.proxy.services.breaker import CircuitBreaker
from launchwright.proxy.services.exit_rows import (
    ExitRow,
    SecretBox,
    endpoint_changed,
    exit_id_of,
    values_of,
)
from launchwright.proxy.services.exit_store import ChangedExit, ExitStore
from launchwright.proxy.services.profiles import ProxyProfiles
from launchwright.proxy.services.redact import scrub


@dataclass(frozen=True)
class SyncResult:
    """What one sync did to one profile. ``outcome``: ``listed`` wrote rows, ``empty`` changed
    nothing for an empty list, ``failed`` means the list call failed."""

    profile: str
    outcome: Literal["listed", "empty", "failed"]
    listed: int = 0
    added: int = 0
    changed: int = 0
    invalidated: int = 0
    released: int = 0


def _same_facts(row: ExitRow, values: dict[str, Any]) -> bool:
    return (
        row.valid
        and row.country == values["country"]
        and row.exit_ip == values["exit_ip"]
        and row.plan == values["plan"]
    )


class ExitSync:
    def __init__(
        self,
        *,
        profiles: ProxyProfiles,
        exits: ExitStore,
        breaker: CircuitBreaker,
        box: SecretBox,
        clock: Clock,
        log: logging.Logger,
    ) -> None:
        self._profiles = profiles
        self._exits = exits
        self._breaker = breaker
        self._box = box
        self._clock = clock
        self._log = log

    def inventory_profiles(self) -> list[str]:
        """The profiles whose driver lists exits."""
        return [p for p in self._profiles.names() if self._profiles.is_inventory(p)]

    async def run(self, profile: str | None = None) -> list[SyncResult]:
        """Sync one inventory profile, or every one. Raise ``proxy.sync.inventory`` for a
        profile without a list."""
        if profile is not None and not self._profiles.is_inventory(profile):
            raise LaunchwrightError(
                "proxy.sync.inventory",
                f'Proxy profile "{profile}" has no exit list to sync; its driver mints sessions',
                context={"profile": profile},
            )
        names = [profile] if profile is not None else self.inventory_profiles()
        return [await self._one(name) for name in names]

    async def _one(self, profile: str) -> SyncResult:
        driver = self._profiles.get(profile)
        try:
            invalidate = getattr(driver, "invalidate", None)
            if invalidate is not None:
                invalidate()
            listed: list[Proxy] = await driver.inventory()
        except Exception as e:  # noqa: BLE001 - a failed list is a result, and the breaker hears it
            fault = fault_of(e)
            await self._breaker.report(profile, fault)
            self._log.warning(
                "proxy.sync.failed",
                extra={"profile": profile, "fault": fault, "error": scrub(str(e))},
            )
            return SyncResult(profile, "failed")
        await self._breaker.report(profile, "ok")
        now = self._clock.now()
        rows = await self._exits.of(profile)
        valid = [r for r in rows if r.valid]
        if not listed and valid:
            self._log.error("proxy.sync.empty", extra={"profile": profile, "valid": len(valid)})
            return SyncResult(profile, "empty")
        by_id = {r.id: r for r in rows}
        plan = getattr(driver, "plan", None)
        added: list[dict[str, Any]] = []
        changed: list[ChangedExit] = []
        seen: list[str] = []
        for proxy in listed:
            row = by_id.get(exit_id_of(profile, proxy.id))
            values = values_of(proxy, self._box, now=now, plan=plan)
            if row is None:
                added.append(values)
            elif endpoint_changed(row, proxy, self._box):
                changed.append(ChangedExit(values, bump=True))
            elif not _same_facts(row, values):
                changed.append(ChangedExit({**values, "secret": row.secret}, bump=False))
            else:
                seen.append(row.id)
        await self._exits.upsert(added, changed, seen, now)
        keep = {exit_id_of(profile, p.id) for p in listed}
        dropped = [r.id for r in valid if r.id not in keep]
        released = await self._exits.invalidate(dropped, now)
        return SyncResult(
            profile,
            "listed",
            listed=len(listed),
            added=len(added),
            changed=len(changed),
            invalidated=len(dropped),
            released=released,
        )

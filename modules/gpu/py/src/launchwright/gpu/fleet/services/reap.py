"""The reaper of the machines: it destroys the dead machines and the orphans of one environment.

It lists the machines of each supplier under the own label prefix. A claimed row can hold a label
without the environment, so then it also lists under the bare prefix, and there it takes only the
machine of a live own row.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import TYPE_CHECKING

from launchwright.kernel import LaunchwrightError

from ...placement.services.suppress import PROVIDER_DEAD
from ...services.store import HostRecord
from ..drivers.gpu_provider.contract import GpuProvider, Machine

if TYPE_CHECKING:
    from .fleet import Fleet

log = logging.getLogger("launchwright.gpu.fleet")


@dataclass(frozen=True)
class _Labels:
    """The labels that one reap reads. ``recorded`` is None when an own label alone is enough."""

    live: frozenset[str]
    recorded: frozenset[str] | None
    prefixes: tuple[str, ...]


@dataclass
class MachineReaper:
    fleet: Fleet
    #: The first time that a reap saw each orphan label.
    first_seen: dict[str, datetime] = field(default_factory=dict)

    async def reap(self) -> list[str]:
        """Destroy the machines that must end, up to the cap of the pass. Return their ids."""
        now = self.fleet.clock()
        rows = await self.fleet.store.hosts()
        labels = await self._labels(rows)
        seen: set[str] = set()
        reaped: list[str] = []
        for name in self._suppliers(rows):
            provider = self.fleet.manager.driver(name)
            for machine in await self._machines(provider, labels):
                if not self._ends(machine, labels, seen, now):
                    continue
                try:
                    await self.fleet.destroy(provider, machine.id, machine.label)
                except LaunchwrightError as error:
                    if error.code != "gpu.fleet.destroy_cap":
                        raise
                    log.warning("reap stopped at the destroy cap", extra={"label": machine.label})
                    return await self._settle(reaped)
                self.first_seen.pop(machine.label, None)
                reaped.append(machine.id)
        for label in set(self.first_seen) - seen:
            del self.first_seen[label]
        return await self._settle(reaped)

    def _suppliers(self, rows: list[HostRecord]) -> list[str]:
        """The suppliers of the plan and of the live rows, because a live setting can take a
        supplier out of the plan while its machines still run."""
        settings = self.fleet.settings
        known = {settings.default, *settings.drivers}
        used = {h.provider for h in rows if h.provider in known}
        return sorted({*self.fleet.supplier_names(), *used})

    async def _labels(self, rows: list[HostRecord]) -> _Labels:
        settings = self.fleet.settings
        live = frozenset(h.label for h in rows)
        own = settings.own_prefix
        if settings.environment is None:
            # The bare prefix also matches the machines of every other environment on the account,
            # so only a label in the host records of this fleet counts.
            every = await self.fleet.store.hosts(live=False)
            return _Labels(live, frozenset(h.label for h in every), (own,))
        bare = any(not label.startswith(own) for label in live)
        return _Labels(live, None, (own, settings.label_prefix) if bare else (own,))

    async def _machines(self, provider: GpuProvider, labels: _Labels) -> list[Machine]:
        found: dict[str, Machine] = {}
        for prefix in labels.prefixes:
            for machine in await asyncio.to_thread(provider.list, prefix):
                found.setdefault(machine.id, machine)
        return list(found.values())

    def _ends(self, machine: Machine, labels: _Labels, seen: set[str], now: datetime) -> bool:
        """True for a dead own machine, and for an orphan after ``orphanGraceSeconds``."""
        label, live = machine.label, machine.label in labels.live
        claimed = live and self.fleet.store.environment is not None
        if not self.fleet.owns(label) and not claimed:
            return False
        if labels.recorded is not None and label not in labels.recorded:
            return False
        if machine.state == "dead":
            return True
        if live:
            return False
        seen.add(label)
        first = self.first_seen.setdefault(label, now)
        return (now - first).total_seconds() >= self.fleet.settings.orphan_grace_seconds

    async def _settle(self, reaped: list[str]) -> list[str]:
        """Mark the hosts of the reaped machines dead and write their cost rows."""
        fleet = self.fleet
        by_machine: Mapping[str, HostRecord] = {
            h.machine_id: h for h in await fleet.store.hosts() if h.machine_id
        }
        for machine_id in reaped:
            host = by_machine.get(machine_id)
            if host is None:
                continue
            at = fleet.clock()
            await fleet.strike(replace(host, released_at=at, release_reason=PROVIDER_DEAD))
            ended = await fleet.store.update_host(
                host.id, state="dead", released_at=at, release_reason=PROVIDER_DEAD
            )
            await fleet.meter.record_machine(ended)
        return reaped


async def other_machines(fleet: Fleet) -> list[Machine]:
    """The machines on the supplier accounts with the label prefix of the project and no own row
    or own label, for example those of an environment that changed its name."""
    labels = {h.label for h in await fleet.store.hosts()}
    found: list[Machine] = []
    for name in fleet.supplier_names():
        provider = fleet.manager.driver(name)
        for machine in await asyncio.to_thread(provider.list, fleet.settings.label_prefix):
            if machine.label not in labels and not fleet.owns(machine.label):
                found.append(machine)
    return found

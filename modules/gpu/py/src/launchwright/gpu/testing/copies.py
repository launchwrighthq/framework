"""A fake ``CopyHosts``: the copies of each host in memory, sized by the plan."""

from __future__ import annotations

import dataclasses
from collections.abc import Callable, Sequence
from datetime import datetime

from launchwright.kernel import LaunchwrightError

from ..placement.services.copies import Copy, HostRoom
from ..placement.services.plan import FleetPlan
from ..services.store import HostRecord


class FakeCopyHosts:
    """Each host has the VRAM of its pool shape, and each copy the ``vram_mb`` of its model.

    ``copies`` holds the copies per host id. A test sets ``busy`` and ``last_used_at`` of a copy
    with ``use``.
    """

    def __init__(self, plan: FleetPlan, clock: Callable[[], datetime]) -> None:
        self.plan = plan
        self.clock = clock
        self.copies: dict[str, list[Copy]] = {}

    async def rooms(self, hosts: Sequence[HostRecord]) -> list[HostRoom]:
        out: list[HostRoom] = []
        for h in hosts:
            total = self.plan.host_vram_mb(self.plan.pool(h.pool))
            held = tuple(self.copies.get(h.id, []))
            free = total - sum(c.vram_mb for c in held)
            out.append(HostRoom(h.id, h.pool, total, free, held))
        return out

    async def load(self, host_id: str, service: str) -> None:
        model = self.plan.models.get(service)
        if model is None:
            raise LaunchwrightError(
                "gpu.copies.model", f"the plan has no model {service}", context={"service": service}
            )
        copy = Copy(service, model.vram_mb, loaded_at=self.clock())
        self.copies.setdefault(host_id, []).append(copy)

    async def unload(self, host_id: str, service: str) -> None:
        held = self.copies.get(host_id, [])
        found = next((c for c in held if c.service == service and c.busy == 0), None)
        if found is None:
            raise LaunchwrightError(
                "gpu.copies.unknown",
                f"host {host_id} holds no idle copy of {service}",
                context={"host": host_id, "service": service},
            )
        held.remove(found)

    def use(self, host_id: str, service: str, *, busy: int = 0, at: datetime | None = None) -> None:
        """Set the running calls and the last use of the first copy of ``service`` on the host."""
        held = self.copies[host_id]
        index = next(i for i, c in enumerate(held) if c.service == service)
        held[index] = dataclasses.replace(held[index], busy=busy, last_used_at=at or self.clock())

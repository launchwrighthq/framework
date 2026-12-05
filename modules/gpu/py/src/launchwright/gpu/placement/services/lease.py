"""The placement owner lease: one placement runner of an environment rents and releases.

Two control replicas that both run placement would rent twice for one queue. The runner takes the
lease at the start of each pass and acts only while it holds it. ``LeaderPlacementLease`` is the
leader lock of the ``queue`` module (a Postgres advisory lock on one connection), named
``gpu.placement.<environment>``. A crashed holder loses its connection and so its lease, and a
clean exit gives the lease back, so another replica takes over at its next pass.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol

from launchwright.queue import LeaderLock


class PlacementLease(Protocol):
    async def acquire(self) -> bool:
        """Take the lease when it is free, or confirm that this holder still has it."""
        ...

    async def release(self) -> None:
        """Give the lease back. A call without the lease does nothing."""
        ...


def lease_name(environment: str | None) -> str:
    """The lock name of one environment. Without ``fleet.environment`` it is ``default``."""
    return f"gpu.placement.{environment or 'default'}"


class LeaderPlacementLease:
    """The lease as the queue leader lock on the database at ``url``."""

    def __init__(
        self, url: str, environment: str | None = None, *, lock: LeaderLock | None = None
    ) -> None:
        self.lock = lock or LeaderLock(lease_name(environment), url)

    async def acquire(self) -> bool:
        return await self.lock.acquire()

    async def release(self) -> None:
        await self.lock.release()


@dataclass
class MemoryLeases:
    """Leases of one process, for tests: the first holder keeps a name until it releases it."""

    holders: dict[str, str] = field(default_factory=dict)

    def lease(self, holder: str, environment: str | None = None) -> PlacementLease:
        return _MemoryLease(self, lease_name(environment), holder)


@dataclass
class _MemoryLease:
    table: MemoryLeases
    name: str
    holder: str

    async def acquire(self) -> bool:
        return self.table.holders.setdefault(self.name, self.holder) == self.holder

    async def release(self) -> None:
        if self.table.holders.get(self.name) == self.holder:
            del self.table.holders[self.name]

"""The placement owner lease: one placement runner of an environment rents and releases.

Two control replicas that both run placement would rent twice for one queue. The runner takes the
lease at the start of each pass and acts only while it holds it. ``LeaderPlacementLease`` is the
leader lock of the ``queue`` module (a Postgres advisory lock on one connection), named
``gpu.placement.<environment>``. A crashed holder loses its connection and so its lease, and a
clean exit gives the lease back, so another replica takes over at its next pass.

The jobs lease is a second lock, one per job table: two environments on one job table would both
rent for the same jobs. The runner that holds the placement lease also holds the jobs lease.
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


class JobsLease(PlacementLease, Protocol):
    """The lock of one job table. ``table`` is its name."""

    table: str


def jobs_lease_name(table: str) -> str:
    return f"gpu.jobs.{table}"


class LeaderJobsLease(LeaderPlacementLease):
    """The jobs lease as the queue leader lock on the database of the job table."""

    def __init__(self, url: str, table: str, *, lock: LeaderLock | None = None) -> None:
        super().__init__(url, lock=lock or LeaderLock(jobs_lease_name(table), url))
        self.table = table


@dataclass(frozen=True)
class JobsHold:
    """The jobs lease in one pass. ``owner`` is another environment that places the table. With no
    ``held`` and no ``owner``, a replica of this environment still has to let go."""

    held: bool = True
    table: str | None = None
    owner: str | None = None


@dataclass
class MemoryLeases:
    """Leases of one process, for tests: the first holder keeps a name until it releases it."""

    holders: dict[str, str] = field(default_factory=dict)

    def lease(self, holder: str, environment: str | None = None) -> PlacementLease:
        return _MemoryLease(self, lease_name(environment), holder)

    def jobs(self, holder: str, table: str) -> JobsLease:
        return _MemoryLease(self, jobs_lease_name(table), holder, table)


@dataclass
class _MemoryLease:
    leases: MemoryLeases
    name: str
    holder: str
    table: str = ""

    async def acquire(self) -> bool:
        return self.leases.holders.setdefault(self.name, self.holder) == self.holder

    async def release(self) -> None:
        if self.leases.holders.get(self.name) == self.holder:
            del self.leases.holders[self.name]

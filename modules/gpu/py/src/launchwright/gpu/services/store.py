"""The fleet store: host, cost ledger and strike rows. ``MemoryFleetStore`` keeps them in memory.

``SqlFleetStore`` (``sql_store.py``) keeps the same rows in the tables of ``tables.py``. The
broker, the control loop and ``lw-fleet`` run in different processes, so a project uses the SQL
store. The memory store serves tests and one-process runs.
"""

from __future__ import annotations

import copy
from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any, Literal, Protocol

from launchwright.kernel import EventBus, LaunchwrightError

from .events import host_added, host_changed

HostState = Literal["requested", "starting", "running", "draining", "released", "dead"]
#: States of a host that the fleet pays for or waits on.
LIVE_STATES: tuple[HostState, ...] = ("requested", "starting", "running", "draining")
LedgerKind = Literal["machine", "call"]


def reports_ready(services: Iterable[str], report: Iterable[tuple[str, str]]) -> bool:
    """True when a ``(name, state)`` report holds a service of ``services`` and each one it holds
    is ``ready``. An agent also reports the services of its image that the host does not run."""
    own = set(services)
    states = [state for name, state in report if name in own]
    return bool(states) and all(state == "ready" for state in states)


@dataclass(frozen=True)
class HostRecord:
    """One rented host. ``token_digest`` is the sha256 of the broker token secret."""

    id: str
    label: str
    pool: str
    shape: str
    provider: str
    trust: Literal["trusted", "untrusted"]
    price_minor: int
    currency: str
    token_digest: str
    services: tuple[str, ...]
    created_at: datetime
    state: HostState = "requested"
    machine_id: str | None = None
    registered_at: datetime | None = None
    last_beat_at: datetime | None = None
    last_work_at: datetime | None = None
    busy: int = 0
    drain: bool = False
    released_at: datetime | None = None
    release_reason: str | None = None
    #: The running code that the agent reports (``running_code`` of ``gpu-image``): the base
    #: half ``B``, the code half ``C`` and the release id. None until the first report.
    base: str | None = None
    code: str | None = None
    release: str | None = None
    #: The VRAM of every GPU of the host in MiB, from its last beat with a reading.
    vram_total_mb: int | None = None
    vram_free_mb: int | None = None
    #: The last ``services`` report of the agent: one ``ServiceBeat`` dump per service (name,
    #: state, ready, live, restarts, version). None until the first report.
    service_states: list[dict[str, Any]] | None = None
    #: The physical machine and its owner, as the provider names them in the offer of the rent.
    #: ``machine_id`` is the instance, new at each rent. None: the provider names no machine.
    provider_machine: str | None = None
    provider_owner: str | None = None
    #: The first beat in which every service of the host was ready.
    ready_at: datetime | None = None

    @property
    def live(self) -> bool:
        return self.state in LIVE_STATES


@dataclass(frozen=True)
class LedgerRow:
    """One cost row. ``machine``: a host span. ``call``: the machine time of one call."""

    id: str
    at: datetime
    kind: LedgerKind
    host_id: str
    provider: str
    shape: str
    pool: str
    seconds: float
    amount_minor: int
    currency: str
    service: str | None = None
    ref: str | None = None


@dataclass(frozen=True)
class StrikeRecord:
    """One failure of a physical machine. ``id`` is the id of the failed host, or
    ``operator-<uuid>`` for a strike that an operator wrote. A cleared strike counts for nothing."""

    id: str
    provider: str
    machine: str
    reason: str
    at: datetime
    owner: str | None = None
    note: str | None = None
    cleared_at: datetime | None = None


class FleetStore(Protocol):
    async def add_host(self, host: HostRecord) -> None: ...

    async def get_host(self, host_id: str) -> HostRecord | None: ...

    async def update_host(self, host_id: str, **changes: Any) -> HostRecord:
        """Change fields of a host. Raise ``gpu.host.unknown`` for an unknown id."""
        ...

    async def update_host_if(
        self, host_id: str, expect_state: str, **changes: Any
    ) -> HostRecord | None:
        """Change fields only while the host is in ``expect_state``; None when it is not."""
        ...

    async def hosts(
        self, *, live: bool = True, pool: str | None = None, since: datetime | None = None
    ) -> list[HostRecord]:
        """Hosts, oldest first. ``live`` keeps only ``LIVE_STATES``. ``since`` keeps the hosts
        created at or after it."""
        ...

    async def add_ledger(self, row: LedgerRow) -> None: ...

    async def ledger(
        self, since: datetime, until: datetime, kind: LedgerKind | None = None
    ) -> list[LedgerRow]:
        """Rows with ``since <= at < until``, oldest first."""
        ...

    async def add_strike(self, strike: StrikeRecord) -> None:
        """Add a strike. A strike whose id the store holds changes nothing."""
        ...

    async def strikes(self, since: datetime) -> list[StrikeRecord]:
        """The strikes with ``at >= since`` that are not cleared, oldest first."""
        ...

    async def clear_strikes(self, provider: str, machine: str, at: datetime) -> int:
        """Clear every open strike of one machine at ``at``. Return the count."""
        ...


def unknown_host(host_id: str) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu.host.unknown", f"no host {host_id} in the fleet store", context={"host": host_id}
    )


class MemoryFleetStore:
    """Hosts, ledger rows and strikes in memory. ``events`` gets the host events, as from the SQL
    store."""

    def __init__(self, *, events: EventBus | None = None) -> None:
        self._hosts: dict[str, HostRecord] = {}
        self._ledger: list[LedgerRow] = []
        self._strikes: dict[str, StrikeRecord] = {}
        self._events = events

    async def add_host(self, host: HostRecord) -> None:
        if host.id in self._hosts:
            raise LaunchwrightError(
                "gpu.host.exists", f"host {host.id} exists", context={"host": host.id}
            )
        self._hosts[host.id] = host
        await host_added(self._events, host)

    async def get_host(self, host_id: str) -> HostRecord | None:
        return self._hosts.get(host_id)

    async def update_host(self, host_id: str, **changes: Any) -> HostRecord:
        held = self._hosts.get(host_id)
        if held is None:
            raise unknown_host(host_id)
        changed = replace(held, **changes)
        self._hosts[host_id] = changed
        await host_changed(self._events, held.state, changed)
        return changed

    async def update_host_if(
        self, host_id: str, expect_state: str, **changes: Any
    ) -> HostRecord | None:
        held = self._hosts.get(host_id)
        if held is None:
            raise unknown_host(host_id)
        if held.state != expect_state:
            return None
        changed = replace(held, **changes)
        self._hosts[host_id] = changed
        await host_changed(self._events, held.state, changed)
        return changed

    async def hosts(
        self, *, live: bool = True, pool: str | None = None, since: datetime | None = None
    ) -> list[HostRecord]:
        rows = sorted(self._hosts.values(), key=lambda h: (h.created_at, h.id))
        return [
            h
            for h in rows
            if (not live or h.live)
            and (pool is None or h.pool == pool)
            and (since is None or h.created_at >= since)
        ]

    async def add_ledger(self, row: LedgerRow) -> None:
        self._ledger.append(copy.copy(row))

    async def ledger(
        self, since: datetime, until: datetime, kind: LedgerKind | None = None
    ) -> list[LedgerRow]:
        rows = [
            r for r in self._ledger if since <= r.at < until and (kind is None or r.kind == kind)
        ]
        return sorted(rows, key=lambda r: (r.at, r.id))

    async def add_strike(self, strike: StrikeRecord) -> None:
        self._strikes.setdefault(strike.id, strike)

    async def strikes(self, since: datetime) -> list[StrikeRecord]:
        rows = [s for s in self._strikes.values() if s.at >= since and s.cleared_at is None]
        return sorted(rows, key=lambda s: (s.at, s.id))

    async def clear_strikes(self, provider: str, machine: str, at: datetime) -> int:
        found = [
            s
            for s in self._strikes.values()
            if (s.provider, s.machine) == (provider, machine) and s.cleared_at is None
        ]
        for strike in found:
            self._strikes[strike.id] = replace(strike, cleared_at=at)
        return len(found)

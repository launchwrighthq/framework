"""The fleet store: host, cost ledger, strike, state and limit event rows of one environment.

A store reads and writes the hosts and the ledger rows of its ``environment`` only. A store with no
environment sees only the rows without one. Strikes are shared by all environments.
``MemoryFleetStore`` keeps the rows in memory.

``SqlFleetStore`` (``sql_store.py``) keeps the same rows in the tables of ``tables.py``. The
broker, the control loop and ``lw-fleet`` run in different processes, so a project uses the SQL
store.
"""

from __future__ import annotations

import asyncio
import copy
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Literal, Protocol

from launchwright.kernel import EventBus, LaunchwrightError

from .events import host_added, host_changed

if TYPE_CHECKING:
    from ..budget.services.limits import LimitRefusal

HostState = Literal["requested", "starting", "running", "draining", "released", "dead"]
#: States of a host that the fleet pays for or waits on.
LIVE_STATES: tuple[HostState, ...] = ("requested", "starting", "running", "draining")
LedgerKind = Literal["machine", "call"]


def day_start(now: datetime) -> datetime:
    """00:00 UTC of the day of ``now``."""
    return now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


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
    #: The environment that owns the host. The store sets it. None: no environment claimed it.
    environment: str | None = None
    #: The group and the card type at the rent. The spend stays with them when the plan changes.
    group: str | None = None
    card: str | None = None
    gpus: int | None = None
    #: Why a person or a bench rented the host by hand. None: the planner rented it.
    purpose: str | None = None
    #: The time when a limit began to stop the host. The grace of its group runs from here.
    stop_at: datetime | None = None
    #: The version that the agent reports. None: an agent that knows no service settings.
    agent: str | None = None

    @property
    def live(self) -> bool:
        return self.state in LIVE_STATES

    @property
    def at_work(self) -> bool:
        """True when the last beat named a job, or when the host took or ended one after it."""
        if self.busy > 0 or self.last_work_at is None:
            return self.busy > 0
        beat = self.last_beat_at or self.registered_at
        return beat is None or self.last_work_at > beat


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
    environment: str | None = None
    group: str | None = None
    card: str | None = None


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


@dataclass(frozen=True)
class RowClaim:
    """What a host row without an environment becomes when an environment claims it."""

    environment: str
    group: str | None = None
    card: str | None = None
    gpus: int | None = None


@dataclass(frozen=True)
class FleetStateRow:
    """The state that the control process of ``environment`` wrote at ``at``. ``jobs_table`` is
    the job table that it places, or None."""

    environment: str
    at: datetime
    jobs_table: str | None
    state: dict[str, Any]


HostCheck = Callable[[list[HostRecord]], "LimitRefusal | None"]
LimitEventKind = Literal["warning", "reached"]


class FleetStore(Protocol):
    @property
    def environment(self) -> str | None: ...

    async def add_host(self, host: HostRecord) -> None: ...

    async def add_host_checked(self, host: HostRecord, check: HostCheck) -> LimitRefusal | None:
        """Add a host when ``check`` returns None for the ``day_hosts`` of its rent day. The read,
        the check and the insert hold one lock per environment, so two rents never both take the
        last place. Return the refusal of ``check``."""
        ...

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

    async def day_hosts(self, since: datetime) -> list[HostRecord]:
        """The hosts that can cost money after ``since``, oldest first: the live ones and those
        released at or after it. A host that ended with no release time also counts."""
        ...

    async def unclaimed(self) -> list[HostRecord]:
        """The hosts of no environment, live or not, oldest first."""
        ...

    async def claim_rows(self, claims: Mapping[str, RowClaim]) -> int:
        """Give hosts, by id, and their ledger rows an environment, a group, a card and GPUs. A
        host that has an environment does not change. Return the count of claimed hosts."""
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

    async def write_state(
        self, at: datetime, state: Mapping[str, Any], jobs_table: str | None
    ) -> None:
        """Replace the state row of the own environment."""
        ...

    async def read_state(self, environment: str | None = None) -> FleetStateRow | None:
        """The state row of ``environment``, by default the own one."""
        ...

    async def jobs_owner(self, jobs_table: str) -> str | None:
        """The environment of the newest state row that names ``jobs_table``."""
        ...

    async def mark_limit(
        self, day: str, level: str, name: str, kind: LimitEventKind, at: datetime
    ) -> bool:
        """Record one limit event of a UTC day. True for the first record only."""
        ...


def unknown_host(host_id: str) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu.host.unknown", f"no host {host_id} in the fleet store", context={"host": host_id}
    )


@dataclass
class _Rows:
    """The rows that memory stores of several environments share."""

    hosts: dict[str, HostRecord] = field(default_factory=dict)
    ledger: list[LedgerRow] = field(default_factory=list)
    strikes: dict[str, StrikeRecord] = field(default_factory=dict)
    states: dict[str, FleetStateRow] = field(default_factory=dict)
    limit_events: set[tuple[str, str, str, str, str]] = field(default_factory=set)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class MemoryFleetStore:
    """The rows in memory. ``events`` gets the host events, as from the SQL store. ``shared`` is a
    store whose rows this one also uses, as two environments on one database."""

    def __init__(
        self,
        *,
        events: EventBus | None = None,
        environment: str | None = None,
        shared: MemoryFleetStore | None = None,
    ) -> None:
        self.environment = environment
        self._rows: _Rows = _Rows() if shared is None else shared._rows
        self._hosts = self._rows.hosts
        self._events = events

    async def add_host(self, host: HostRecord) -> None:
        if host.id in self._hosts:
            raise LaunchwrightError(
                "gpu.host.exists", f"host {host.id} exists", context={"host": host.id}
            )
        host = replace(host, environment=self.environment)
        self._hosts[host.id] = host
        await host_added(self._events, host)

    async def add_host_checked(self, host: HostRecord, check: HostCheck) -> LimitRefusal | None:
        async with self._rows.lock:
            refusal = check(await self.day_hosts(day_start(host.created_at)))
            if refusal is None:
                await self.add_host(host)
            return refusal

    async def get_host(self, host_id: str) -> HostRecord | None:
        held = self._hosts.get(host_id)
        return held if held is not None and held.environment == self.environment else None

    async def _change(self, held: HostRecord, changes: dict[str, Any]) -> HostRecord:
        changed = replace(held, **changes)
        self._hosts[held.id] = changed
        await host_changed(self._events, held.state, changed)
        return changed

    async def update_host(self, host_id: str, **changes: Any) -> HostRecord:
        held = await self.get_host(host_id)
        if held is None:
            raise unknown_host(host_id)
        return await self._change(held, changes)

    async def update_host_if(
        self, host_id: str, expect_state: str, **changes: Any
    ) -> HostRecord | None:
        held = await self.get_host(host_id)
        if held is None:
            raise unknown_host(host_id)
        return await self._change(held, changes) if held.state == expect_state else None

    def _of(self, environment: str | None) -> list[HostRecord]:
        rows = [h for h in self._hosts.values() if h.environment == environment]
        return sorted(rows, key=lambda h: (h.created_at, h.id))

    async def hosts(
        self, *, live: bool = True, pool: str | None = None, since: datetime | None = None
    ) -> list[HostRecord]:
        return [
            h
            for h in self._of(self.environment)
            if (not live or h.live)
            and (pool is None or h.pool == pool)
            and (since is None or h.created_at >= since)
        ]

    async def day_hosts(self, since: datetime) -> list[HostRecord]:
        return [
            h
            for h in self._of(self.environment)
            if h.live or h.released_at is None or h.released_at >= since
        ]

    async def unclaimed(self) -> list[HostRecord]:
        return self._of(None)

    async def claim_rows(self, claims: Mapping[str, RowClaim]) -> int:
        found = [h for h in self._of(None) if h.id in claims]
        for host in found:
            claim = claims[host.id]
            self._hosts[host.id] = replace(
                host,
                environment=claim.environment,
                group=claim.group,
                card=claim.card,
                gpus=claim.gpus,
            )
            self._rows.ledger[:] = [
                replace(r, environment=claim.environment, group=claim.group, card=claim.card)
                if r.host_id == host.id and r.environment is None
                else r
                for r in self._rows.ledger
            ]
        return len(found)

    async def add_ledger(self, row: LedgerRow) -> None:
        self._rows.ledger.append(replace(row, environment=self.environment))

    async def ledger(
        self, since: datetime, until: datetime, kind: LedgerKind | None = None
    ) -> list[LedgerRow]:
        rows = [
            r
            for r in self._rows.ledger
            if r.environment == self.environment
            and since <= r.at < until
            and (kind is None or r.kind == kind)
        ]
        return sorted(rows, key=lambda r: (r.at, r.id))

    async def add_strike(self, strike: StrikeRecord) -> None:
        self._rows.strikes.setdefault(strike.id, strike)

    async def strikes(self, since: datetime) -> list[StrikeRecord]:
        rows = [s for s in self._rows.strikes.values() if s.at >= since and s.cleared_at is None]
        return sorted(rows, key=lambda s: (s.at, s.id))

    async def clear_strikes(self, provider: str, machine: str, at: datetime) -> int:
        found = [
            s
            for s in self._rows.strikes.values()
            if (s.provider, s.machine) == (provider, machine) and s.cleared_at is None
        ]
        for strike in found:
            self._rows.strikes[strike.id] = replace(strike, cleared_at=at)
        return len(found)

    async def write_state(
        self, at: datetime, state: Mapping[str, Any], jobs_table: str | None
    ) -> None:
        name = self.environment or ""
        self._rows.states[name] = FleetStateRow(name, at, jobs_table, copy.deepcopy(dict(state)))

    async def read_state(self, environment: str | None = None) -> FleetStateRow | None:
        return copy.deepcopy(self._rows.states.get(environment or self.environment or ""))

    async def jobs_owner(self, jobs_table: str) -> str | None:
        rows = [r for r in self._rows.states.values() if r.jobs_table == jobs_table]
        return max(rows, key=lambda r: r.at).environment if rows else None

    async def mark_limit(
        self, day: str, level: str, name: str, kind: LimitEventKind, at: datetime
    ) -> bool:
        key = (self.environment or "", day, level, name, kind)
        first = key not in self._rows.limit_events
        self._rows.limit_events.add(key)
        return first

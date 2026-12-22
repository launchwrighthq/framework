"""Model-copy placement: put copies of model services into the free VRAM of running hosts.

A host can hold copies of several services at once. ``plan_copies`` is a pure function of the
host readings, the service asks and the time, like ``reconcile``. One pass:

1. Unload: a copy with no running call, idle for ``idle_unload_seconds``, of a service that
   has no queued call and more copies than ``warm``, leaves (reason ``idle``).
2. Load: each service with queued calls wants ``ceil((queued + running) / per_copy)`` copies,
   at most ``max_copies``. A missing copy goes to the host with the least free VRAM that still
   fits it (best fit), so large free blocks stay for large models. ``floor_mb`` of each host
   stays free.
3. Evict: when no host has room, the planner frees room on one host by evicting idle copies
   (no running call) of services that have no queued call and a lower or equal priority than
   the taker, in this order: copies idle for ``idle_unload_seconds``, copies that load in under
   ``cheap_load_seconds``, then the rest; the longest idle first. It never evicts a copy that
   serves a call, the last copy of a service with queued calls, or a copy of a service with a
   higher priority. A host takes one eviction per pass, so one pass cannot empty the fleet.
4. Need: a copy that finds no room even with evictions is a ``Need``. Only then does a host
   rent pay off; ``copy_rents`` turns the needs into ``Rent`` actions per pool.

The asks come in priority order (higher ``priority`` first, then more queued calls), so a scarce
host goes to the most urgent service.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol

from ...services.store import HostRecord
from .plan import FleetPlan
from .reconcile import Action, Drain, Release, Rent, ServiceLoad


@dataclass(frozen=True)
class Copy:
    """One loaded copy of a service on a host. ``busy`` is the count of its running calls."""

    service: str
    vram_mb: int
    busy: int = 0
    last_used_at: datetime | None = None
    loaded_at: datetime | None = None


@dataclass(frozen=True)
class HostRoom:
    """The VRAM reading of one running host and the copies it holds."""

    host_id: str
    pool: str
    vram_total_mb: int
    vram_free_mb: int
    copies: tuple[Copy, ...] = ()


@dataclass(frozen=True)
class ServiceAsk:
    """What one service asks for. ``per_copy`` is the calls that one copy serves at once."""

    service: str
    vram_mb: int
    queued: int = 0
    running: int = 0
    per_copy: int = 1
    max_copies: int = 1
    warm: int = 0
    priority: int = 0
    load_seconds: float = 60.0


@dataclass(frozen=True)
class CopyRules:
    floor_mb: int = 1024
    idle_unload_seconds: float = 600.0
    cheap_load_seconds: float = 60.0


@dataclass(frozen=True)
class Load:
    host_id: str
    service: str
    reason: str


@dataclass(frozen=True)
class Unload:
    host_id: str
    service: str
    reason: str


@dataclass(frozen=True)
class Need:
    """Copies of a service that find no room on any running host."""

    service: str
    copies: int
    vram_mb: int


@dataclass(frozen=True)
class CopyPlan:
    loads: tuple[Load, ...] = ()
    unloads: tuple[Unload, ...] = ()
    needs: tuple[Need, ...] = ()


class CopyHosts(Protocol):
    """The copies on the running hosts: their VRAM readings, and the load and unload commands.

    ``rooms`` gives one ``HostRoom`` per host that it can read. A host that it cannot read takes
    no copy in this pass. ``load`` and ``unload`` raise ``LaunchwrightError`` on a failure.
    """

    async def rooms(self, hosts: Sequence[HostRecord]) -> Sequence[HostRoom]: ...

    async def load(self, host_id: str, service: str) -> None: ...

    async def unload(self, host_id: str, service: str) -> None: ...


def service_asks(plan: FleetPlan, loads: Mapping[str, ServiceLoad]) -> list[ServiceAsk]:
    """The ask of each model of the plan, with the queued and running calls of its service. The
    calls of each group count too."""
    asks: list[ServiceAsk] = []
    for model in plan.models.values():
        load = loads.get(model.name, ServiceLoad())
        every = (load, *load.groups.values())
        asks.append(
            ServiceAsk(
                model.name,
                model.vram_mb,
                queued=sum(part.queued for part in every),
                running=sum(part.running for part in every),
                per_copy=model.per_copy,
                max_copies=model.max_copies,
                warm=model.warm,
                priority=model.priority,
                load_seconds=model.load_seconds,
            )
        )
    return asks


type _Drop = Callable[["_Room", Copy, str], None]


@dataclass
class _Room:
    host_id: str
    free_mb: int
    copies: list[Copy] = field(default_factory=list)
    evicted: bool = False


def _idle_seconds(c: Copy, now: datetime) -> float:
    since = c.last_used_at or c.loaded_at
    return math.inf if since is None else (now - since).total_seconds()


def plan_copies(
    hosts: Sequence[HostRoom],
    asks: Sequence[ServiceAsk],
    now: datetime,
    rules: CopyRules | None = None,
) -> CopyPlan:
    """The loads, unloads and needs of one pass. See the module docstring for the rules."""
    r = rules or CopyRules()
    by_service = {a.service: a for a in asks}
    rooms = {
        h.host_id: _Room(h.host_id, h.vram_free_mb - r.floor_mb, list(h.copies)) for h in hosts
    }
    counts: dict[str, int] = {}
    for room in rooms.values():
        for c in room.copies:
            counts[c.service] = counts.get(c.service, 0) + 1
    loads: list[Load] = []
    unloads: list[Unload] = []
    needs: list[Need] = []

    def drop(room: _Room, c: Copy, reason: str) -> None:
        room.copies.remove(c)
        room.free_mb += c.vram_mb
        counts[c.service] -= 1
        unloads.append(Unload(room.host_id, c.service, reason))

    def waiting(service: str) -> bool:
        ask = by_service.get(service)
        return ask is not None and ask.queued > 0

    for room in rooms.values():
        for c in list(room.copies):
            ask = by_service.get(c.service)
            warm = ask.warm if ask is not None else 0
            if (
                c.busy == 0
                and not waiting(c.service)
                and counts[c.service] > warm
                and _idle_seconds(c, now) >= r.idle_unload_seconds
            ):
                drop(room, c, "idle")

    ordered = sorted(asks, key=lambda a: (-a.priority, -a.queued, a.service))
    for ask in ordered:
        if ask.queued == 0:
            continue
        wanted = min(ask.max_copies, math.ceil((ask.queued + ask.running) / ask.per_copy))
        missing = wanted - counts.get(ask.service, 0)
        unplaced = 0
        for _ in range(max(0, missing)):
            target = _best_fit(rooms.values(), ask.vram_mb)
            reason = "free room"
            if target is None:
                target = _evict_for(rooms.values(), ask, by_service, now, r, drop)
                reason = "after eviction"
            if target is None:
                unplaced += 1
                continue
            target.copies.append(Copy(ask.service, ask.vram_mb, loaded_at=now))
            target.free_mb -= ask.vram_mb
            counts[ask.service] = counts.get(ask.service, 0) + 1
            loads.append(Load(target.host_id, ask.service, reason))
        if unplaced:
            needs.append(Need(ask.service, unplaced, ask.vram_mb))
    return CopyPlan(tuple(loads), tuple(unloads), tuple(needs))


def _best_fit(rooms: Iterable[_Room], vram_mb: int) -> _Room | None:
    fitting = [room for room in rooms if room.free_mb >= vram_mb]
    return min(fitting, key=lambda room: (room.free_mb, room.host_id), default=None)


def _evict_for(
    rooms: Iterable[_Room],
    taker: ServiceAsk,
    asks: Mapping[str, ServiceAsk],
    now: datetime,
    r: CopyRules,
    drop: _Drop,
) -> _Room | None:
    """Free room for one copy of ``taker`` on one host, or None when no host can make it."""
    best: tuple[tuple[float, ...], _Room, list[Copy]] | None = None
    for room in rooms:
        if room.evicted:
            continue
        victims = _victims(room, taker, asks, now, r)
        freed, chosen = room.free_mb, list[Copy]()
        for c in victims:
            if freed >= taker.vram_mb:
                break
            chosen.append(c)
            freed += c.vram_mb
        if freed < taker.vram_mb:
            continue
        cost = (float(len(chosen)), float(sum(c.vram_mb for c in chosen)))
        if best is None or cost < best[0]:
            best = (cost, room, chosen)
    if best is None:
        return None
    _, room, chosen = best
    for c in chosen:
        drop(room, c, f"evicted for {taker.service}")
    room.evicted = True
    return room


def _victims(
    room: _Room,
    taker: ServiceAsk,
    asks: Mapping[str, ServiceAsk],
    now: datetime,
    r: CopyRules,
) -> list[Copy]:
    """The copies of a host that may leave for ``taker``, the first to go first."""

    def allowed(c: Copy) -> bool:
        ask = asks.get(c.service)
        if c.busy > 0 or c.service == taker.service:
            return False
        if ask is not None and ask.queued > 0:
            return False
        return ask is None or ask.priority <= taker.priority

    def order(c: Copy) -> tuple[int, float]:
        ask = asks.get(c.service)
        idle = _idle_seconds(c, now)
        if idle >= r.idle_unload_seconds:
            rank = 0
        elif (ask.load_seconds if ask is not None else math.inf) < r.cheap_load_seconds:
            rank = 1
        else:
            rank = 2
        return rank, -idle

    return sorted((c for c in room.copies if allowed(c)), key=order)


def copy_rents(
    plan: FleetPlan,
    needs: Sequence[Need],
    reason: str = "copies",
    *,
    starting: Mapping[str, int] | None = None,
    room: Mapping[str, int] | None = None,
) -> list[Rent]:
    """The hosts to rent for the needs: per pool, the needed VRAM over the VRAM of one host of
    its shape, rounded up. A service that no pool lists rents nothing.

    ``starting`` gives the hosts per pool that are rented but not running yet. Their VRAM counts
    as room, so a pass does not rent again for a copy that waits for a host. ``room`` caps the
    count per pool, for example ``max`` minus the live hosts.
    """
    per_pool: dict[str, int] = {}
    for need in needs:
        pool = plan.pool_of_service(need.service)
        if pool is None:
            continue
        per_pool[pool.name] = per_pool.get(pool.name, 0) + need.copies * need.vram_mb
    rents: list[Rent] = []
    for name, vram in sorted(per_pool.items()):
        host_mb = plan.host_vram_mb(plan.pool(name))
        rest = vram - (starting or {}).get(name, 0) * host_mb
        if rest <= 0:
            continue
        count = math.ceil(rest / host_mb)
        if room is not None:
            count = min(count, room.get(name, 0))
        if count > 0:
            rents.append(Rent(name, count, reason))
    return rents


async def copy_steps(
    copies: CopyHosts,
    plan: FleetPlan,
    loads: Mapping[str, ServiceLoad],
    hosts: Sequence[HostRecord],
    fleet_steps: Sequence[Action],
    now: datetime,
    rules: CopyRules,
) -> list[Load | Unload | Rent]:
    """The copy steps of a pass that also takes ``fleet_steps``."""
    released = {s.host_id for s in fleet_steps if isinstance(s, Release | Drain)}
    running = [
        h
        for h in hosts
        if h.state == "running" and not h.drain and h.stop_at is None and h.id not in released
    ]
    result = plan_copies(await copies.rooms(running), service_asks(plan, loads), now, rules)
    live: dict[str, int] = {}
    starting: dict[str, int] = {}
    for h in hosts:
        if h.live and not h.drain:
            live[h.pool] = live.get(h.pool, 0) + 1
            if h.state != "running":
                starting[h.pool] = starting.get(h.pool, 0) + 1
    for s in fleet_steps:
        if isinstance(s, Rent):
            starting[s.pool] = starting.get(s.pool, 0) + s.count
            live[s.pool] = live.get(s.pool, 0) + s.count
    room = {name: max(0, p.max - live.get(name, 0)) for name, p in plan.pools.items()}

    def waited(service: str) -> bool:
        pool = plan.pool_of_service(service)
        oldest = loads.get(service, ServiceLoad()).oldest_queued_seconds
        return pool is not None and (oldest or 0.0) >= pool.rent_after_seconds

    needs = [n for n in result.needs if waited(n.service)]
    rents = copy_rents(plan, needs, starting=starting, room=room)
    return [*result.unloads, *result.loads, *rents]

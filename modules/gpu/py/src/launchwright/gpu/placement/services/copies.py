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

Only a host of a group claims the calls of that group, so each group with calls has its own ask.
Its copies, at most ``max_copies``, go to the hosts of the group. The calls with no group use the
copies that the groups leave.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Protocol

from ...budget.services.limits import DEFAULT_GROUP
from ...services.store import HostRecord
from .plan import FleetPlan
from .reconcile import Action, Drain, PoolDemand, Release, Rent, ServiceLoad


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
    """The VRAM reading of one running host and the copies it holds. The runner fills ``group`` and
    ``own_jobs_only`` from the row and the pool of the host."""

    host_id: str
    pool: str
    vram_total_mb: int
    vram_free_mb: int
    copies: tuple[Copy, ...] = ()
    group: str | None = None
    #: The host claims no call without a group.
    own_jobs_only: bool = False


@dataclass(frozen=True)
class ServiceAsk:
    """What one service asks for. ``per_copy`` is the calls that one copy serves at once. ``group``
    is the group of the calls, or None for the calls with no group."""

    service: str
    vram_mb: int
    queued: int = 0
    running: int = 0
    per_copy: int = 1
    max_copies: int = 1
    warm: int = 0
    priority: int = 0
    load_seconds: float = 60.0
    group: str | None = None

    @property
    def wanted(self) -> int:
        """The copies for the calls, before ``max_copies``."""
        return math.ceil((self.queued + self.running) / self.per_copy) if self.queued else 0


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
    group: str | None = None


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
    """The asks of each model of the plan: one for the calls with no group, and one for each group
    that has calls and a pool for them."""
    asks: list[ServiceAsk] = []
    for model in plan.models.values():
        load = loads.get(model.name, ServiceLoad())
        plain = ServiceAsk(
            model.name,
            model.vram_mb,
            queued=load.queued,
            running=load.running,
            per_copy=model.per_copy,
            max_copies=model.max_copies,
            warm=model.warm,
            priority=model.priority,
            load_seconds=model.load_seconds,
        )
        asks.append(plain)
        asks += [
            replace(plain, group=name, queued=part.queued, running=part.running)
            for name, part in sorted(load.groups.items())
            if plan.pool_of_service(model.name, name) is not None
        ]
    return asks


type _Drop = Callable[["_Room", Copy, str], None]


@dataclass
class _Room:
    host_id: str
    free_mb: int
    copies: list[Copy] = field(default_factory=list)
    evicted: bool = False
    group: str | None = None
    own_jobs_only: bool = False

    def serves(self, ask: ServiceAsk) -> bool:
        """True when this host claims the calls of ``ask``."""
        return not self.own_jobs_only if ask.group is None else self.group == ask.group

    def holds(self, service: str) -> int:
        return sum(1 for c in self.copies if c.service == service)


def _merged(asks: Sequence[ServiceAsk]) -> dict[str, ServiceAsk]:
    """One ask per service with the calls of all its groups."""
    found: dict[str, ServiceAsk] = {}
    for ask in asks:
        held = found.get(ask.service)
        if held is not None:
            ask = replace(held, queued=held.queued + ask.queued, running=held.running + ask.running)
        found[ask.service] = ask
    return found


def _missing(ask: ServiceAsk, asks: Sequence[ServiceAsk], rooms: Collection[_Room]) -> int:
    """The copies that ``ask`` still needs. The calls with no group get no copy that a group
    needs, and the copies on all hosts that serve them stay in ``max_copies``."""
    own = [room for room in rooms if room.serves(ask)]
    total = sum(room.holds(ask.service) for room in own)
    taken = 0
    for other in asks if ask.group is None else ():
        if other.group is not None and other.service == ask.service:
            held = sum(room.holds(ask.service) for room in own if room.serves(other))
            taken += min(held, other.wanted)
    return max(0, min(ask.wanted - (total - taken), ask.max_copies - total))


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
    by_service = _merged(asks)
    rooms = {
        h.host_id: _Room(
            h.host_id,
            h.vram_free_mb - r.floor_mb,
            list(h.copies),
            group=h.group,
            own_jobs_only=h.own_jobs_only,
        )
        for h in hosts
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

    def urgency(ask: ServiceAsk) -> tuple[int, int, str, bool, str]:
        queued = by_service[ask.service].queued
        return (-ask.priority, -queued, ask.service, ask.group is None, ask.group or "")

    for ask in sorted(asks, key=urgency):
        own = [room for room in rooms.values() if room.serves(ask)]
        unplaced = 0
        for _ in range(_missing(ask, asks, rooms.values())):
            target = _best_fit(own, ask.vram_mb)
            reason = "free room"
            if target is None:
                target = _evict_for(own, ask, by_service, now, r, drop)
                reason = "after eviction"
            if target is None:
                unplaced += 1
                continue
            target.copies.append(Copy(ask.service, ask.vram_mb, loaded_at=now))
            target.free_mb -= ask.vram_mb
            counts[ask.service] = counts.get(ask.service, 0) + 1
            loads.append(Load(target.host_id, ask.service, reason))
        if unplaced:
            needs.append(Need(ask.service, unplaced, ask.vram_mb, ask.group))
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
        pool = plan.pool_of_service(need.service, need.group)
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


def _grouped(
    rooms: Sequence[HostRoom], hosts: Sequence[HostRecord], plan: FleetPlan
) -> list[HostRoom]:
    """``rooms`` with the group that each host claims for."""
    groups = {host.id: host.group for host in hosts}
    found: list[HostRoom] = []
    for room in rooms:
        pool = plan.pools.get(room.pool)
        own = groups.get(room.host_id) or (DEFAULT_GROUP if pool is None else pool.group)
        only = pool is not None and pool.own_jobs_only
        found.append(replace(room, group=own, own_jobs_only=only))
    return found


async def copy_steps(
    copies: CopyHosts,
    plan: FleetPlan,
    loads: Mapping[str, ServiceLoad],
    hosts: Sequence[HostRecord],
    fleet_steps: Sequence[Action],
    now: datetime,
    rules: CopyRules,
    demand: Mapping[str, PoolDemand] | None = None,
) -> list[Load | Unload | Rent]:
    """The copy steps of a pass that also takes ``fleet_steps``. ``max`` and the cap of ``demand``
    bound the rents of each pool."""
    released = {s.host_id for s in fleet_steps if isinstance(s, Release | Drain)}
    running = [
        h
        for h in hosts
        if h.state == "running" and not h.drain and h.stop_at is None and h.id not in released
    ]
    rooms = _grouped(await copies.rooms(running), running, plan)
    result = plan_copies(rooms, service_asks(plan, loads), now, rules)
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
    room: dict[str, int] = {}
    for name, p in plan.pools.items():
        cap = (demand or {}).get(name, PoolDemand()).cap
        most = p.max if cap is None else min(p.max, cap)
        room[name] = max(0, most - live.get(name, 0))

    def waited(need: Need) -> bool:
        pool = plan.pool_of_service(need.service, need.group)
        load = loads.get(need.service, ServiceLoad())
        if need.group is not None:
            load = load.groups.get(need.group, ServiceLoad())
        return pool is not None and (load.oldest_queued_seconds or 0.0) >= pool.rent_after_seconds

    needs = [n for n in result.needs if waited(n)]
    rents = copy_rents(plan, needs, starting=starting, room=room)
    return [*result.unloads, *result.loads, *rents]

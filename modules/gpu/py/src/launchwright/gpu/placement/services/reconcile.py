"""Reconcile: a pure function from the plan, the load and the hosts to a list of actions.

The rules:

- the calls of a pool are the queued and running jobs of its services; a service that several
  pools list drives only the first pool of the plan that lists it;
- a job with a group drives the first pool of that group that lists its service;
- a pool needs ``ceil(calls / batch)`` hosts, bounded by ``warm``, ``min`` and ``max``;
- the demand of the project (``PoolDemand``) adds a wanted count with no wait, a cap beside
  ``max`` and an idle time; a host that it names as in use counts as busy;
- a rent waits until the oldest queued call of the pool waited ``rent_after_seconds``;
- a host that carries no call and did no work for ``idle_seconds`` is released when the pool
  needs fewer hosts; a host that starts is not released for demand (the watchdog reaper ends a
  host that never beats);
- with more hosts than ``max``, the surplus that carries no call is released at once, starting
  hosts first, with no ``idle_seconds`` wait;
- a host that reports another ``base`` than its pool (the ``untrusted`` variant for an untrusted
  host) drains, and a drained one with no call is released; the pool rents its replacement
  without the ``rent_after_seconds`` wait;
- a host whose row names another group than its pool drains in the same way, because it claims
  no job of the new group;
- a rented host with no call whose card is not in the card list of its pool is released, and the
  pool rents another one only when it needs one in a later pass;
- at the daily budget cap the result is one ``StopAll`` and no ``Rent``. The other limits stop
  hosts in ``limit_stops.py``.
"""

from __future__ import annotations

import math
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime

from ...budget.services.budget import BudgetState
from ...services.store import HostRecord
from .groups import allowed_cards
from .plan import FleetPlan, Pool


@dataclass(frozen=True)
class ServiceLoad:
    """The jobs of one service (job kind) with no group. ``oldest_queued_seconds`` is the wait of
    the oldest due queued job, or None. ``groups`` holds the jobs of each group."""

    queued: int = 0
    running: int = 0
    oldest_queued_seconds: float | None = None
    groups: Mapping[str, ServiceLoad] = field(default_factory=dict)


@dataclass(frozen=True)
class PoolDemand:
    """What the project needs from a pool in one pass, apart from the queue. No value changes a
    setting, and ``max`` and each limit still hold."""

    #: The hosts that the project needs now. The pool rents them with no wait.
    want: int | None = None
    #: The most hosts of this pass.
    cap: int | None = None
    #: The idle time of this pass.
    idle_seconds: float | None = None
    #: The ids of hosts that hold work outside the queue.
    in_use: tuple[str, ...] = ()


@dataclass(frozen=True)
class Rent:
    pool: str
    count: int
    reason: str


@dataclass(frozen=True)
class Release:
    """``at`` is set at a limit: the host first stops to take calls at ``at``, and it gets its
    grace when it took one meanwhile."""

    host_id: str
    pool: str
    reason: str
    at: datetime | None = None


@dataclass(frozen=True)
class Drain:
    """Ask a host to finish its calls and take no new one."""

    host_id: str
    pool: str
    reason: str


@dataclass(frozen=True)
class StopAll:
    """The environment reached its limit: release each host that counts under it. A busy host
    first gets the grace of its group."""

    reason: str


@dataclass(frozen=True)
class Stop:
    """Let a busy host finish its calls at a limit. It takes no new one from ``at`` on, and it ends
    at ``until`` unless the grace changes."""

    host_id: str
    pool: str
    reason: str
    at: datetime
    until: datetime


@dataclass(frozen=True)
class Resume:
    """Let a stopping host serve again, because no limit stops it now."""

    host_id: str
    pool: str


type Action = Rent | Release | Drain | StopAll | Stop | Resume


@dataclass(frozen=True)
class Target:
    """The hosts that a pool gets. ``want`` is the need before ``max`` and the cap, and ``cut``
    says which of them lowered it."""

    count: int
    reason: str
    want: int
    cut: str | None = None


def idle_seconds(host: HostRecord, now: datetime) -> float:
    since = host.last_work_at or host.registered_at or host.created_at
    return (now - since).total_seconds()


def pool_loads(plan: FleetPlan, pool: Pool, loads: Mapping[str, ServiceLoad]) -> list[ServiceLoad]:
    """The jobs that drive ``pool``: those with no group and those of its group."""
    found: list[ServiceLoad] = []
    for service in pool.services:
        load = loads.get(service, ServiceLoad())
        if plan.pool_of_service(service) is pool:
            found.append(load)
        grouped = load.groups.get(pool.group)
        if grouped is not None and plan.pool_of_service(service, pool.group) is pool:
            found.append(grouped)
    return found


def in_use(demand: Mapping[str, PoolDemand]) -> frozenset[str]:
    """The hosts that the project names as in use, in any pool."""
    return frozenset(host for entry in demand.values() for host in entry.in_use)


def with_use(hosts: Sequence[HostRecord], used: frozenset[str]) -> list[HostRecord]:
    """The hosts, each one of ``used`` with one call at least."""
    return [replace(h, busy=max(1, h.busy)) if h.id in used else h for h in hosts]


def pool_target(
    pool: Pool, loads: Sequence[ServiceLoad], current: int, demand: PoolDemand
) -> Target:
    """The hosts that ``pool`` needs for ``loads`` and ``demand``, with ``current`` hosts now."""
    calls = sum(load.queued + load.running for load in loads)
    count, reason = math.ceil(calls / pool.batch), "demand"
    waited = any(
        load.queued and (load.oldest_queued_seconds or 0.0) >= pool.rent_after_seconds
        for load in loads
    )
    if count > current and not waited:
        count, reason = current, "waiting"
    for least, name in ((demand.want or 0, "want"), (pool.warm, "warm"), (pool.min, "min")):
        if least > count:
            count, reason = least, name
    most, limit = pool.max, "max"
    if demand.cap is not None and demand.cap < most:
        most, limit = demand.cap, "the cap"
    if count <= most:
        return Target(count, reason, count)
    return Target(most, "max", count, f"want {count} is above {limit} {most}")


def planned(hosts: Sequence[HostRecord]) -> list[HostRecord]:
    """The hosts that the planner may count and release. A person or a bench releases a host with
    a ``purpose``, and a stopping host takes no new call."""
    return [h for h in hosts if h.purpose is None and h.stop_at is None]


def reconcile_pool(
    plan: FleetPlan,
    pool: Pool,
    loads: Mapping[str, ServiceLoad],
    hosts: Sequence[HostRecord],
    now: datetime,
    demand: PoolDemand | None = None,
    owned: Collection[str] = (),
) -> list[Action]:
    outside = _outside_cards(plan, pool, hosts, owned)
    loaded = pool_loads(plan, pool, loads)
    return _pool_actions(pool, loaded, hosts, now, demand or PoolDemand(), outside)


def _outside_cards(
    plan: FleetPlan, pool: Pool, hosts: Sequence[HostRecord], owned: Collection[str]
) -> frozenset[str]:
    """The free rented hosts of ``pool`` whose card is not in its card list. A host with no card
    in its row stays, because nothing says that its card is wrong."""
    allowed = allowed_cards(plan, pool)
    if allowed is None:
        return frozenset()
    return frozenset(
        h.id
        for h in hosts
        if h.pool == pool.name
        and h.state == "running"
        and not h.at_work
        and h.provider not in owned
        and h.card is not None
        and h.card not in allowed
    )


def outdated(pool: Pool, host: HostRecord) -> str | None:
    """Why ``pool`` must replace ``host``: another base, or another group in its row."""
    # A host runs the base of its own trust level (``Pool.untrusted``).
    if pool.variant(host.trust).other_base(host.base):
        return "base"
    return "group" if host.group not in (None, pool.group) else None


def current_hosts(pool: Pool, hosts: Sequence[HostRecord]) -> int:
    """The live hosts of ``pool`` that the wait rule counts. An outdated host counts, so its
    replacement does not wait."""
    live = [h for h in hosts if h.pool == pool.name and h.live]
    return sum(1 for h in live if not h.drain or outdated(pool, h))


def _pool_actions(
    pool: Pool,
    loads: Sequence[ServiceLoad],
    hosts: Sequence[HostRecord],
    now: datetime,
    demand: PoolDemand,
    outside: Collection[str] = (),
) -> list[Action]:
    live = [h for h in hosts if h.pool == pool.name and h.live]
    stale = {h.id: why for h in live if (why := outdated(pool, h)) is not None}
    actions: list[Action] = [
        Release(h.id, pool.name, stale[h.id]) if h.drain else Drain(h.id, pool.name, stale[h.id])
        for h in live
        if h.id in stale and not (h.drain and h.at_work)
    ]
    mine = [h for h in live if not h.drain and h.id not in stale]
    found = pool_target(pool, loads, current_hosts(pool, hosts), demand)
    target = found.count
    actions.extend(Release(h.id, pool.name, "cards") for h in mine if h.id in outside)
    if target > len(mine):
        why = "replace" if stale else found.reason
        return [*actions, Rent(pool.name, target - len(mine), why)]
    mine = [h for h in mine if h.id not in outside]
    active = len(mine)
    if target >= active:
        return actions
    most = pool.max if demand.cap is None else min(pool.max, demand.cap)
    over = _over_max(mine, most, now)
    idle_after = pool.idle_seconds if demand.idle_seconds is None else demand.idle_seconds
    idle = sorted(
        (
            h
            for h in mine
            if h.state == "running"
            and h.busy == 0
            and idle_seconds(h, now) >= idle_after
            and h not in over
        ),
        key=lambda h: -idle_seconds(h, now),
    )
    return [
        *actions,
        *(Release(h.id, pool.name, "max") for h in over),
        *(Release(h.id, pool.name, "idle") for h in idle[: active - len(over) - target]),
    ]


def _over_max(mine: Sequence[HostRecord], most: int, now: datetime) -> list[HostRecord]:
    """The hosts above ``most`` that carry no call, starting hosts first. A rent in flight
    (``requested``) is not among them."""
    free = [h for h in mine if not h.at_work and h.state in ("starting", "running")]
    free.sort(key=lambda h: (h.state == "running", -idle_seconds(h, now)))
    return free[: max(0, len(mine) - most)]


def reconcile(
    plan: FleetPlan,
    loads: Mapping[str, ServiceLoad],
    hosts: Sequence[HostRecord],
    now: datetime,
    budget: BudgetState | None = None,
    *,
    demand: Mapping[str, PoolDemand] | None = None,
    owned: Collection[str] = (),
) -> list[Action]:
    """The actions that bring the fleet to the plan. At the budget cap: one ``StopAll``. A host
    with a ``purpose`` or a ``stop_at`` stays out of the plan. ``owned``: the providers whose hosts
    keep any card."""
    if budget is not None and budget.stopped:
        return [StopAll(f"daily budget: {budget.line()}")]
    actions: list[Action] = []
    asks = demand or {}
    used = in_use(asks)
    counted = with_use(planned(hosts), used)
    for pool in plan.pools.values():
        actions.extend(reconcile_pool(plan, pool, loads, counted, now, asks.get(pool.name), owned))
    # An agent that drains ends its services, and with them the work that the project named.
    return [a for a in actions if not (isinstance(a, Drain) and a.host_id in used)]

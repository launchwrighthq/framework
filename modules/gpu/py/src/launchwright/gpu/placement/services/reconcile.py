"""Reconcile: a pure function from the plan, the load and the hosts to a list of actions.

The rules:

- the calls of a pool are the queued and running jobs of its services; a service that several
  pools list drives only the first pool of the plan that lists it;
- a pool needs ``ceil(calls / batch)`` hosts, bounded by ``warm``, ``min`` and ``max``;
- a rent waits until the oldest queued call of the pool waited ``rent_after_seconds``;
- a host that carries no call and did no work for ``idle_seconds`` is released when the pool
  needs fewer hosts; a host that starts is not released for demand (the watchdog reaper ends a
  host that never beats);
- with more hosts than ``max``, the surplus that carries no call is released at once, starting
  hosts first, with no ``idle_seconds`` wait;
- a host that reports another ``base`` than its pool (the ``untrusted`` variant for an untrusted
  host) drains, and a drained one with no call is released; the pool rents its replacement
  without the ``rent_after_seconds`` wait;
- at the daily budget cap the result is one ``StopAll`` and no ``Rent``.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime

from ...budget.services.budget import BudgetState
from ...services.store import HostRecord
from .plan import FleetPlan, Pool


@dataclass(frozen=True)
class ServiceLoad:
    """The jobs of one service (job kind). ``oldest_queued_seconds`` is the wait of the oldest
    due queued job, or None."""

    queued: int = 0
    running: int = 0
    oldest_queued_seconds: float | None = None


@dataclass(frozen=True)
class Rent:
    pool: str
    count: int
    reason: str


@dataclass(frozen=True)
class Release:
    host_id: str
    pool: str
    reason: str


@dataclass(frozen=True)
class Drain:
    """Ask a host to finish its calls and take no new one."""

    host_id: str
    pool: str
    reason: str


@dataclass(frozen=True)
class StopAll:
    """Release every live host. The runner applies it with ``Fleet.down``."""

    reason: str


type Action = Rent | Release | Drain | StopAll


def idle_seconds(host: HostRecord, now: datetime) -> float:
    since = host.last_work_at or host.registered_at or host.created_at
    return (now - since).total_seconds()


def _pool_loads(plan: FleetPlan, pool: Pool, loads: Mapping[str, ServiceLoad]) -> list[ServiceLoad]:
    return [
        loads.get(service, ServiceLoad())
        for service in pool.services
        if plan.pool_of_service(service) is pool
    ]


def reconcile_pool(
    plan: FleetPlan,
    pool: Pool,
    loads: Mapping[str, ServiceLoad],
    hosts: Sequence[HostRecord],
    now: datetime,
) -> list[Action]:
    live = [h for h in hosts if h.pool == pool.name and h.live]
    # A host runs the base of its own trust level (``Pool.untrusted``).
    stale = [h for h in live if pool.variant(h.trust).other_base(h.base)]
    actions: list[Action] = [
        Drain(h.id, pool.name, "base") if not h.drain else Release(h.id, pool.name, "base")
        for h in stale
        if not h.drain or h.busy == 0
    ]
    mine = [h for h in live if not h.drain and h not in stale]
    active = len(mine)
    # A host on another base still counts for the wait rule, so its replacement does not wait.
    current = active + len(stale)
    pool_loads = _pool_loads(plan, pool, loads)
    calls = sum(load.queued + load.running for load in pool_loads)
    target, reason = math.ceil(calls / pool.batch), "demand"
    waited = any(
        load.queued and (load.oldest_queued_seconds or 0.0) >= pool.rent_after_seconds
        for load in pool_loads
    )
    if target > current and not waited:
        target, reason = current, "waiting"
    if pool.warm > target:
        target, reason = pool.warm, "warm"
    if pool.min > target:
        target, reason = pool.min, "min"
    if target > pool.max:
        target, reason = pool.max, "max"
    if target > active:
        return [*actions, Rent(pool.name, target - active, "replace" if stale else reason)]
    if target == active:
        return actions
    over = _over_max(pool, mine, now)
    idle = sorted(
        (
            h
            for h in mine
            if h.state == "running"
            and h.busy == 0
            and idle_seconds(h, now) >= pool.idle_seconds
            and h not in over
        ),
        key=lambda h: -idle_seconds(h, now),
    )
    return [
        *actions,
        *(Release(h.id, pool.name, "max") for h in over),
        *(Release(h.id, pool.name, "idle") for h in idle[: active - len(over) - target]),
    ]


def _over_max(pool: Pool, mine: Sequence[HostRecord], now: datetime) -> list[HostRecord]:
    """The hosts above ``max`` that carry no call, starting hosts first. A rent in flight
    (``requested``) is not among them."""
    free = [h for h in mine if h.busy == 0 and h.state in ("starting", "running")]
    free.sort(key=lambda h: (h.state == "running", -idle_seconds(h, now)))
    return free[: max(0, len(mine) - pool.max)]


def reconcile(
    plan: FleetPlan,
    loads: Mapping[str, ServiceLoad],
    hosts: Sequence[HostRecord],
    now: datetime,
    budget: BudgetState | None = None,
) -> list[Action]:
    """The actions that bring the fleet to the plan. At the budget cap: one ``StopAll``."""
    if budget is not None and budget.stopped:
        return [StopAll(f"daily budget: {budget.line()}")]
    actions: list[Action] = []
    for pool in plan.pools.values():
        actions.extend(reconcile_pool(plan, pool, loads, hosts, now))
    return actions

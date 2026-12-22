"""The hosts that a limit stops, as a pure function.

A free host ends at once. A busy one gets ``stop_at``, the time of its stop, and takes no new call.
It ends when its calls end, or when the grace of its group is over. Each pass uses the grace in
force. A host with a ``stop_at`` that no limit stops any more serves again. A host of an owned
provider stops only when its pool is on ``stop``.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from datetime import datetime, timedelta

from ...budget.services.limits import (
    LimitSet,
    Reached,
    Usage,
    card_name,
    excess,
    group_of,
    reached,
    stopped_groups,
)
from ...services.store import HostRecord
from .plan import FleetPlan
from .reconcile import Release, Resume, Stop, StopAll

type HostStep = Release | Stop | Resume


def hit_text(hit: Reached) -> str:
    """The release reason of a limit that is used up or on ``stop``."""
    name = f"{hit.level} {hit.name}".rstrip()
    if hit.kind == "mode":
        return f"limit: {name} is on stop"
    return f"limit: {name} at {hit.spent} of {hit.limit} {hit.currency} minor units"


def stop_reasons(
    plan: FleetPlan, limits: LimitSet, usage: Usage, hosts: Sequence[HostRecord]
) -> dict[str, str]:
    """Why each host must stop, by host id. The environment limit is not among them."""
    hits = {(hit.level, hit.name): hit_text(hit) for hit in reversed(reached(limits, usage))}
    shares = stopped_groups(limits, usage)
    gone = {host.id for host in excess(limits, usage, hosts)}
    found: dict[str, str] = {}
    for host in hosts:
        pool = plan.pools.get(host.pool)
        if pool is not None and pool.mode == "stop":
            found[host.id] = f"limit: pool {pool.name} is on stop"
        if host.provider in usage.owned or host.id in found:
            continue
        group = group_of(host)
        reason = (
            hits.get(("group", group))
            or hits.get(("card", card_name(host)))
            or hits.get(("supplier", host.provider))
        )
        if reason is None and group in shares:
            reason = f"limit: {shares[group].text}"
        if reason is None and host.id in gone:
            reason = "limit: more GPUs than a limit allows"
        if reason is not None:
            found[host.id] = reason
    return found


def grace_end(host: HostRecord, limits: LimitSet) -> datetime | None:
    """The end of the grace of a stopping host, or None for a host that no limit stops."""
    if host.stop_at is None:
        return None
    grace = limits.grace_seconds.get(group_of(host), limits.default_grace)
    return host.stop_at + timedelta(seconds=grace)


def host_stop(host: HostRecord, reason: str, limits: LimitSet, now: datetime) -> HostStep | None:
    """The step for one host that must stop, or None while its grace runs."""
    grace = limits.grace_seconds.get(group_of(host), limits.default_grace)
    end = grace_end(host, limits)
    if grace <= 0 or (end is not None and now >= end):
        return Release(host.id, host.pool, reason)
    if not host.at_work:
        return Release(host.id, host.pool, reason, at=host.stop_at or now)
    if end is None:
        return Stop(host.id, host.pool, reason, now, now + timedelta(seconds=grace))
    return None


def host_steps(
    hosts: Iterable[HostRecord], reasons: Mapping[str, str], limits: LimitSet, now: datetime
) -> list[HostStep]:
    """The steps for the hosts of ``reasons``, and a resume for each other stopping host. The
    graces go first, so a failed release never delays one."""
    steps: list[HostStep] = []
    for host in hosts:
        if host.id in reasons:
            step = host_stop(host, reasons[host.id], limits, now)
            if step is not None:
                steps.append(step)
        elif host.stop_at is not None:
            steps.append(Resume(host.id, host.pool))
    return sorted(steps, key=lambda step: isinstance(step, Release))


def environment_stop(limits: LimitSet, usage: Usage) -> Reached | None:
    """The limit of the environment that stops every host that counts, or None."""
    return next((hit for hit in reached(limits, usage) if hit.level == "environment"), None)


def limit_steps(
    plan: FleetPlan,
    limits: LimitSet,
    usage: Usage,
    hosts: Sequence[HostRecord],
    now: datetime,
    environment_text: str,
) -> list[StopAll | HostStep]:
    """The steps that bring ``hosts`` under the limits. A limit of the environment gives one
    ``StopAll`` with ``environment_text``, and then only the owned hosts get steps of their own."""
    reasons = stop_reasons(plan, limits, usage, hosts)
    if environment_stop(limits, usage) is None:
        return [*host_steps(hosts, reasons, limits, now)]
    owned = [h for h in hosts if h.provider in usage.owned]
    return [StopAll(environment_text), *host_steps(owned, reasons, limits, now)]

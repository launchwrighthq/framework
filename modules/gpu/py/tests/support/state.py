"""One plan with groups as a resolved plan, its hosts, and the fleet state of them."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from launchwright.gpu.budget.services.limits import Usage, measure
from launchwright.gpu.placement import parse_plan
from launchwright.gpu.placement.services.resolve import FileLimits, Resolved, resolve
from launchwright.gpu.services.fleet_state import HostView, PoolReport, fleet_state
from launchwright.gpu.services.store import HostRecord

from .groups import groups_plan

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)
ENVIRONMENT = "production"
INTERVAL = 30.0
OWNED = "local-docker"


def make_resolved(
    live: Mapping[str, Any] | None = None,
    file: FileLimits | None = None,
    **tables: Mapping[str, Any],
) -> Resolved:
    """The plan of ``groups_plan`` with its tables changed by ``tables``, and ``live`` over it."""
    plan = parse_plan(groups_plan(**tables))
    return resolve(plan, file or FileLimits(), live or {}, suppliers=("vast", "runpod"))


def make_host(host_id: str, pool: str = "chat", **changes: Any) -> HostRecord:
    """A running host of ``pool`` that ran for one hour at 60 minor units."""
    values: dict[str, Any] = {
        "id": host_id,
        "label": f"lw-{ENVIRONMENT}-{pool}-{host_id}",
        "pool": pool,
        "shape": pool,
        "provider": "vast",
        "trust": "untrusted",
        "price_minor": 60,
        "currency": "USD",
        "token_digest": "d" * 64,
        "services": ("text.chat",),
        "created_at": NOW - timedelta(hours=1),
        "registered_at": NOW - timedelta(minutes=50),
        "state": "running",
        "group": "chat",
        "card": "small",
        "gpus": 1,
    }
    return HostRecord(**{**values, **changes})


def usage_of(hosts: Sequence[HostRecord], at: datetime = NOW) -> Usage:
    return measure(hosts, at, (OWNED,), environment=ENVIRONMENT)


def make_state(
    resolved: Resolved,
    hosts: Sequence[HostRecord] = (),
    at: datetime = NOW,
    pools: Mapping[str, PoolReport] | None = None,
    **more: Any,
) -> dict[str, Any]:
    """The state after a pass at ``at`` that found ``hosts``."""
    views = [HostView(host, host.busy > 0, host.provider == OWNED) for host in hosts]
    return fleet_state(
        environment=ENVIRONMENT,
        at=at,
        interval_seconds=INTERVAL,
        resolved=resolved,
        usage=usage_of(hosts, at),
        hosts=views,
        pools=pools or {},
        unclaimed_rows=0,
        **more,
    )

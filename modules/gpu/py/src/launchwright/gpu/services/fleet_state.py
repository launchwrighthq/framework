"""The state of one fleet as JSON: the builder of the control process, and the reader of the row.

``fixtures/state/state.json`` holds one full state, which the console reads with the same shape.
Money is in minor units and times are ISO 8601 in UTC. This file does no I/O.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal

from ..budget.services.limits import (
    Level,
    Limit,
    LimitSet,
    Reached,
    Share,
    Usage,
    Use,
    card_name,
    gpus_of,
    group_of,
    kept,
    reached,
    stopped_groups,
)
from ..cost.services.cost import cost_minor, overlap_seconds
from .names import service_key
from .store import FleetStateRow, HostRecord, day_start

if TYPE_CHECKING:
    # The placement package imports the broker, which reads the state, so these imports wait.
    from ..placement.services.plan import FleetPlan
    from ..placement.services.resolve import Resolved, ServiceSettings

VERSION = 1
#: A state that is older than this many passes is stale.
STALE_PASSES = 3
SERVICE_PREFIX = "gpu.service."

type Json = dict[str, Any]


@dataclass(frozen=True)
class PoolReport:
    """What one pass did for a pool. ``cut`` says what lowered ``want``. ``reason`` is why the
    pool cannot rent, since ``since``, and ``error`` is the last error of a supplier."""

    want: int | None = None
    cut: str | None = None
    reason: str | None = None
    text: str | None = None
    since: datetime | None = None
    error: str | None = None


@dataclass(frozen=True)
class HostView:
    """One machine. ``busy`` also counts the work outside the queue that the project names."""

    host: HostRecord
    busy: bool
    owned: bool
    waits_for_image: bool = False


def fleet_state(
    *,
    environment: str,
    at: datetime,
    interval_seconds: float,
    resolved: Resolved,
    usage: Usage,
    hosts: Sequence[HostView],
    pools: Mapping[str, PoolReport],
    unclaimed_rows: int,
    waiting: Mapping[str, int] | None = None,
    notes: Sequence[str] = (),
    default_supplier: str | None = None,
) -> Json:
    """The state after one pass. ``waiting`` maps a group to its waiting jobs. A pool that names
    no supplier rents from ``default_supplier``, or with None from any configured one."""
    plan, limits = resolved.plan, resolved.limits
    live = [view for view in hosts if view.host.live]
    return {
        "version": VERSION,
        "environment": environment,
        "at": iso(at),
        "intervalSeconds": interval_seconds,
        "currency": _currencies(resolved, usage),
        "limits": _limit_rows(environment, limits, usage),
        "groups": _group_rows(
            plan, limits, waiting or {}, _stopped_offers(resolved, usage, default_supplier)
        ),
        "pools": _pool_rows(plan, live, pools),
        "cards": [
            {"name": card.name, "vramGb": card.vram_gb, "maxPriceMinor": card.max_price_minor}
            for card in plan.cards.values()
        ],
        "cardSets": {name: list(cards) for name, cards in plan.card_sets.items()},
        "suppliers": sorted({*limits.suppliers, *plan.known_suppliers()}),
        "services": [service_key(service) for service in plan.services()],
        "hosts": [_host_row(view, at, usage) for view in live],
        "values": [
            {
                "key": value.key,
                "value": _plain(value.value),
                "level": value.level,
                "source": value.source,
                "own": value.own,
            }
            for value in resolved.values
        ],
        "unused": list(resolved.unused),
        "notes": list(dict.fromkeys((*resolved.notes, *notes))),
        "unclaimedRows": unclaimed_rows,
    }


def waits_for_image(
    host: HostRecord, resolved: Resolved, services: Iterable[str] | None = None
) -> bool:
    """True when a service of ``host`` has a live setting and the agent of the host cannot take
    it. ``services`` replaces the services of the host. A host that never registered waits for
    its first beat, not for an image."""
    if host.agent is not None or host.registered_at is None:
        return False
    names = host.services if services is None else services
    return any(service_key(name) in resolved.services for name in names)


def iso(at: datetime) -> str:
    return at.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _plain(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, tuple | list):
        return [_plain(item) for item in value]
    return value


def _currencies(resolved: Resolved, usage: Usage) -> list[str]:
    """The currencies in use. The first one is that of the environment limit, else of the
    highest spend, else of another limit, else of a shape."""
    limits = resolved.limits
    spent = usage.environment.spent
    named = (
        *(limits.environment.daily or {}),
        *sorted(spent, key=lambda currency: -spent[currency]),
        *(c for by_name in _named(limits) for limit in by_name.values() for c in limit.daily or {}),
        *(shape.currency for shape in resolved.plan.shapes.values()),
    )
    return list(dict.fromkeys(named))


def _named(limits: LimitSet) -> tuple[Mapping[str, Limit], ...]:
    return (limits.groups, limits.cards, limits.suppliers)


def _limit_rows(environment: str, limits: LimitSet, usage: Usage) -> list[Json]:
    """The rows of the environment, of each group, and of each card and supplier with a limit or
    a use. A group that left the plan keeps its row while it has a use."""
    hits: dict[tuple[Level, str], Reached] = {}
    for hit in reached(limits, usage):
        hits.setdefault((hit.level, hit.name), hit)
    stopped = stopped_groups(limits, usage)
    unused = kept(limits, usage)

    def row(level: Level, name: str, limit: Limit, use: Use) -> Json:
        hit = hits.get((level, usage.name if level == "environment" else name))
        kind: str | None = None if hit is None else hit.kind
        text = None if hit is None else _hit_text(level, name, hit, use)
        share, rest = None, None
        if level == "group":
            share, rest = limits.shares.get(name), unused.get(name)
            if hit is None and name in stopped:
                kind, text = "share", stopped[name].text
        elif level == "environment" and unused:
            rest = _sum(unused.values())
        return {
            "level": level,
            "name": name,
            "mode": limit.mode,
            "daily": None if limit.daily is None else dict(limit.daily),
            "maxGpus": limit.max_gpus,
            "spent": {**dict.fromkeys(limit.daily or {}, 0), **use.spent},
            "gpus": use.gpus,
            "reached": kind,
            "text": text,
            "share": _share(share),
            "kept": _share(rest),
        }

    rows = [row("environment", environment, limits.environment, usage.environment)]
    for name in dict.fromkeys((*limits.groups, *usage.groups)):
        limit = limits.groups.get(name, Limit())
        rows.append(row("group", name, limit, usage.groups.get(name, Use())))
    tables: tuple[tuple[Level, Mapping[str, Limit], Mapping[str, Use]], ...] = (
        ("card", limits.cards, usage.cards),
        ("supplier", limits.suppliers, usage.suppliers),
    )
    for level, by_name, uses in tables:
        for name in dict.fromkeys((*by_name, *uses)):
            limit = by_name.get(name, Limit())
            if limit != Limit() or name in uses:
                rows.append(row(level, name, limit, uses.get(name, Use())))
    return rows


def _hit_text(level: Level, name: str, hit: Reached, use: Use) -> str:
    if hit.kind == "mode":
        return f"{level} {name} is on stop"
    text = f"{level} {name} at {hit.spent} of {hit.limit} {hit.currency} minor units"
    return f"{text}, with a machine of unknown price" if hit.currency in use.blind else text


def _share(share: Share | None) -> Json | None:
    return None if share is None else {"daily": dict(share.daily), "gpus": share.gpus}


def _sum(shares: Collection[Share]) -> Share:
    daily: dict[str, int] = {}
    for share in shares:
        for currency, amount in share.daily.items():
            daily[currency] = daily.get(currency, 0) + amount
    return Share(daily, sum(share.gpus for share in shares))


def _stopping(limits: Mapping[str, Limit]) -> dict[str, Limit]:
    """``limits`` with only the parts that stop machines: the mode ``stop`` and the daily limit."""
    return {
        name: Limit("stop" if limit.mode == "stop" else "run", limit.daily)
        for name, limit in limits.items()
    }


def _stopped_offers(
    resolved: Resolved, usage: Usage, default_supplier: str | None
) -> dict[str, Json]:
    """The groups for which each machine that they could rent has a stopped card type or supplier,
    with the level and the name of the first of these limits."""
    # The placement package imports the broker, which reads the state, so this import waits.
    from ..placement.services.rent_blocks import rent_block

    plan, limits = resolved.plan, resolved.limits
    stops = LimitSet(cards=_stopping(limits.cards), suppliers=_stopping(limits.suppliers))
    defaults = tuple(limits.suppliers) if default_supplier is None else (default_supplier,)
    found: dict[str, Json] = {}
    rents: set[str] = set()
    for pool in plan.pools.values():
        suppliers = pool.suppliers or plan.shape_of(pool).suppliers or defaults
        running = pool.model_copy(update={"mode": "run"})
        block = rent_block(plan, running, stops, usage, suppliers, usage.owned)
        if block is None:
            rents.add(pool.group)
        elif block.refusal is not None:
            stop = {"level": block.refusal.level, "name": block.refusal.name}
            found.setdefault(pool.group, stop)
    return {group: stop for group, stop in found.items() if group not in rents}


def _group_rows(
    plan: FleetPlan,
    limits: LimitSet,
    waiting: Mapping[str, int],
    stopped: Mapping[str, Json],
) -> list[Json]:
    """``stoppedBy`` is there only for a group of ``stopped``."""
    rows: list[Json] = []
    for name in limits.groups:
        group = plan.groups.get(name)
        row: Json = {
            "name": name,
            "cards": [] if group is None else list(group.cards or ()),
            "pools": [pool.name for pool in plan.pools.values() if pool.group == name],
            "graceSeconds": limits.grace_seconds.get(name, limits.default_grace),
            "queued": limits.queued.get(name, "wait"),
        }
        if name in waiting:
            row["waiting"] = waiting[name]
        if name in stopped:
            row["stoppedBy"] = stopped[name]
        rows.append(row)
    return rows


def _pool_rows(
    plan: FleetPlan, live: Sequence[HostView], reports: Mapping[str, PoolReport]
) -> list[Json]:
    rows: list[Json] = []
    for pool in plan.pools.values():
        report = reports.get(pool.name, PoolReport())
        rows.append(
            {
                "name": pool.name,
                "group": pool.group,
                "services": list(pool.services),
                "min": pool.min,
                "max": pool.max,
                "hosts": sum(1 for view in live if view.host.pool == pool.name),
                "want": report.want,
                "cut": report.cut,
                "reason": report.reason,
                "text": report.text,
                "since": None if report.since is None else iso(report.since),
                "error": report.error,
            }
        )
    return rows


def _host_state(host: HostRecord) -> str:
    """The state of the row, with ``ready`` for a running host that serves and ``draining`` for
    each host that takes no new call. An agent with no service report counts as ready."""
    if host.drain:
        return "draining"
    if host.state != "running":
        return host.state
    return "starting" if host.ready_at is None and host.service_states else "ready"


def _host_row(view: HostView, at: datetime, usage: Usage) -> Json:
    """``spentMinor`` is the spend since 00:00 UTC, with the price rules of the limits."""
    host = view.host
    price = host.price_minor if host.price_minor > 0 else usage.highest.get(host.currency, 0)
    seconds = overlap_seconds(host.created_at, host.released_at or at, day_start(at), at)
    return {
        "id": host.id,
        "label": host.label,
        "pool": host.pool,
        "group": group_of(host),
        "card": card_name(host),
        "gpus": gpus_of(host),
        "supplier": host.provider,
        "state": _host_state(host),
        "busy": view.busy,
        "owned": view.owned,
        "priceMinor": host.price_minor,
        "currency": host.currency,
        "spentMinor": 0 if view.owned else cost_minor(price, seconds),
        "createdAt": iso(host.created_at),
        "idleSince": iso(host.last_work_at or host.registered_at or host.created_at),
        "stopAt": None if host.stop_at is None else iso(host.stop_at),
        "purpose": host.purpose,
        "waitsForImage": view.waits_for_image,
    }


@dataclass(frozen=True)
class StateView:
    """What the broker and the commands read of a state. An empty view blocks nothing and holds
    no service setting."""

    state: Mapping[str, Any] = field(default_factory=dict)
    at: datetime | None = None

    def _rows(self, table: str, keep: Callable[[Mapping[str, Any]], bool]) -> list[Json]:
        return [row for row in self.state.get(table, ()) if keep(row)]

    def stale(self, now: datetime) -> bool:
        """True with no state, or with one that is older than ``STALE_PASSES`` passes."""
        if self.at is None:
            return True
        limit = timedelta(seconds=STALE_PASSES * float(self.state.get("intervalSeconds", 0)))
        return now - self.at > limit

    def service_settings(self, name: str) -> ServiceSettings:
        """The live settings of a service. None keeps the value of the agent file."""
        # The placement package imports the broker, which reads the state, so this import waits.
        from ..placement.services.resolve import ServiceSettings

        prefix = f"{SERVICE_PREFIX}{service_key(name)}."
        live = self._rows("values", lambda v: v["source"] == "live" and v["key"].startswith(prefix))
        return ServiceSettings(**{row["key"].removeprefix(prefix): row["value"] for row in live})

    def queued(self, group: str) -> Literal["wait", "fail"]:
        """What the waiting jobs of ``group`` do at a limit."""
        rows = self._rows("groups", lambda g: g["name"] == group)
        return "fail" if rows and rows[0]["queued"] == "fail" else "wait"

    def group_blocked(self, group: str) -> str | None:
        """The text of ``blocking_limit``, or None when no limit stops ``group``."""
        limit = self.blocking_limit(group)
        return None if limit is None else str(limit["text"])

    def blocking_limit(self, group: str) -> Json | None:
        """The limit row that stops ``group``: the mode ``stop``, a used up daily limit or the
        shares of the other groups. The limits of card types and suppliers stop the group when
        they leave it no machine to rent. The mode ``hold`` and a GPU limit stop no group."""
        own = self._limits("environment", None) + self._limits("group", group)
        if own:
            return own[0]
        for row in self._rows("groups", lambda g: g["name"] == group and "stoppedBy" in g):
            stop = row["stoppedBy"]
            return self._limits(stop["level"], stop["name"])[0]
        return None

    def _limits(self, level: Level, name: str | None) -> list[Json]:
        return self._rows(
            "limits",
            lambda row: row["level"] == level
            and row["reached"] is not None
            and (name is None or row["name"] == name),
        )

    def serves(
        self, service: str, group: str | None = None, *, own_jobs_only: Collection[str] = ()
    ) -> bool:
        """True when a live machine takes a job of ``service``. A job with a ``group`` needs a
        machine of it. A job with none needs a pool outside ``own_jobs_only``."""
        pools = {row["name"] for row in self._rows("pools", lambda p: service in p["services"])}
        if group is None:
            pools -= set(own_jobs_only)
        return any(
            row["pool"] in pools
            and row["state"] != "draining"
            and row["stopAt"] is None
            and (group is None or row["group"] == group)
            for row in self.state.get("hosts", ())
        )


def read_view(row: FleetStateRow | None) -> StateView:
    """The view of a state row. No row, or a row of another version, gives the empty view."""
    if row is None or row.state.get("version") != VERSION:
        return StateView()
    return StateView(row.state, row.at)

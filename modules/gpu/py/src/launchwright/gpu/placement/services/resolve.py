"""The resolver: the plan file and the live settings as one effective plan and one set of limits.

The levels of a value, from general to specific: built in, environment (limits only), defaults,
group, shape, pool. The nearest level that sets a value wins, and at one level a live value wins
over the file. Give ``resolve`` the plan of the file each time, never an effective plan.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from ...budget.services.limits import Limit, LimitSet, Mode, Share, fit_shares
from ...fleet.drivers.gpu_provider.contract import Shape
from ...services.names import (
    LIMIT_FIELDS,
    NAMED_FIELDS,
    PLAIN_FIELDS,
    SHARED_FIELDS,
)
from ...settings import LimitSettings
from .cards import vram_floor
from .groups import Group, Queued, allowed_cards, expand_cards, given_values
from .live_values import family_names, read_live
from .plan import FleetPlan, Pool

ValueLevel = Literal[
    "built in",
    "environment",
    "defaults",
    "group",
    "shape",
    "pool",
    "card",
    "supplier",
    "service",
]
ValueSource = Literal["built in", "file", "live"]

#: The pool values that come from the file only.
FILE_FIELDS = (
    "image",
    "command",
    "disk_gb",
    "cuda_versions",
    "min_driver",
    "min_ram_per_gpu_gb",
    "currency",
)
#: The values that the effective shape takes from the nearest level as they are.
SHAPE_FIELDS = (
    "order",
    "geolocation",
    "min_reliability",
    "min_inet_down_mbps",
    "spot",
    *(name for name in FILE_FIELDS if name != "image"),
)
#: The values that the pool itself holds, from every level.
POOL_FIELDS = ("idle_seconds", "rent_after_seconds", "ready_deadline_seconds")
#: The values that only the pool sets.
OWN_FIELDS = ("mode", "min", "max", "warm", "batch")

BUILT_IN: Mapping[str, Any] = {
    **{name: Shape.model_fields[name].default for name in (*SHAPE_FIELDS, "suppliers", "gpus")},
    **{name: Pool.model_fields[name].default for name in (*POOL_FIELDS, *OWN_FIELDS)},
    "grace_seconds": 600.0,
    "queued": "wait",
    "warn_percent": 80,
}


@dataclass(frozen=True)
class FileLimits:
    """The environment level of the file: the ``gpu`` section and the ``PassSource``. None: not
    set."""

    mode: Mode | None = None
    daily: Mapping[str, int] | None = None
    max_gpus: int | Literal["none"] | None = None
    grace_seconds: float | None = None
    queued: Queued | None = None
    warn_percent: int | None = None


@dataclass(frozen=True)
class ResolvedValue:
    """One value with its origin. ``own``: the level that ``key`` names sets it."""

    key: str
    value: Any
    level: ValueLevel
    source: ValueSource
    own: bool


@dataclass(frozen=True)
class ServiceSettings:
    """The live settings of one service. None keeps the value of the agent file."""

    copies: int | None = None
    ready_seconds: float | None = None
    stall_seconds: float | None = None


@dataclass(frozen=True)
class Resolved:
    """``plan`` is effective: each pool has a shape with its concrete values. ``unused`` holds the
    live keys that name nothing of the plan. ``services`` is by settings key name and holds the
    services with a live value."""

    plan: FleetPlan
    limits: LimitSet
    values: tuple[ResolvedValue, ...] = ()
    unused: tuple[str, ...] = ()
    notes: tuple[str, ...] = ()
    services: Mapping[str, ServiceSettings] = field(default_factory=dict)


def file_limits(limit: LimitSettings, daily: Mapping[str, int] | None) -> FileLimits:
    """The environment level of ``gpu.limit`` and of a daily limit per currency."""
    return FileLimits(daily=daily, **limit.model_dump())


@dataclass(frozen=True)
class _Layer:
    """One level: the live values under ``prefix`` and the values of the file."""

    level: ValueLevel
    prefix: str
    file: Mapping[str, Any]


class _Resolver:
    def __init__(
        self, plan: FleetPlan, file: FileLimits, live: Mapping[str, Any], suppliers: Collection[str]
    ) -> None:
        self.plan = plan
        self.names = family_names(plan, suppliers)
        read = read_live(plan, live, self.names)
        self.live = read.values
        self.unused = read.unused
        self.notes = list(read.notes)
        self.rows: list[ResolvedValue] = []
        given = {name: getattr(file, name) for name in PLAIN_FIELDS["limit"]}
        self.environment = _Layer(
            "environment", "gpu.limit", {k: v for k, v in given.items() if v not in (None, {})}
        )
        self.defaults = _Layer("defaults", "gpu.defaults", given_values(plan.defaults))

    def pick(self, name: str, layers: Sequence[_Layer]) -> ResolvedValue:
        """The value of ``name`` at the first layer, which its key names, or the nearest one
        behind it. ``layers`` go from specific to general."""
        key = f"{layers[0].prefix}.{name}"
        for layer in layers:
            own = layer is layers[0]
            live = f"{layer.prefix}.{name}"
            if live in self.live:
                return ResolvedValue(key, self.live[live], layer.level, "live", own)
            if name in layer.file:
                return ResolvedValue(key, layer.file[name], layer.level, "file", own)
        return ResolvedValue(key, BUILT_IN.get(name), "built in", "built in", False)

    def row(self, name: str, *layers: _Layer) -> Any:
        """The value of ``name``, kept as a row of the result."""
        found = self.pick(name, layers)
        self.rows.append(found)
        return found.value

    def group_layer(self, name: str) -> _Layer:
        group = self.plan.groups.get(name)
        file = {} if group is None else given_values(group)
        return _Layer("group", f"gpu.group.{name}", file)

    def limit(self, *layers: _Layer) -> Limit:
        """The limit of the first layer. The mode never inherits: the strictest one wins later."""
        return Limit(
            mode=self.row("mode", layers[0]) or "run",
            daily=_amounts(self.row("daily", *layers)),
            max_gpus=_count(self.row("max_gpus", *layers)),
        )

    def limits(self) -> LimitSet:
        environment = self.limit(self.environment)
        self.row("grace_seconds", self.environment)
        self.row("queued", self.environment)
        warn = self.row("warn_percent", self.environment)
        for name in SHARED_FIELDS:
            self.row(name, self.defaults)
        for name in ("daily", "max_gpus"):
            self.row(name, self.defaults)
        default_grace = self.row("grace_seconds", self.defaults, self.environment)
        self.row("queued", self.defaults, self.environment)
        groups: dict[str, Limit] = {}
        shares: dict[str, Share] = {}
        grace: dict[str, float] = {}
        queued: dict[str, Queued] = {}
        for name in self.names["group"]:
            own = self.group_layer(name)
            self.row("cards", own)
            for shared in SHARED_FIELDS:
                self.row(shared, own, self.defaults)
            groups[name] = self.limit(own, self.defaults)
            grace[name] = self.row("grace_seconds", own, self.defaults, self.environment)
            queued[name] = self.row("queued", own, self.defaults, self.environment)
            share = Share(self.row("share_daily", own) or {}, self.row("share_gpus", own) or 0)
            if share != Share():
                shares[name] = share
                self._check_share(name, share, groups[name])
        fitted, notes = fit_shares(environment, shares)
        self.notes.extend(notes)
        return LimitSet(
            environment=environment,
            groups=groups,
            cards=self._named_limits("card"),
            suppliers=self._named_limits("supplier"),
            shares=fitted,
            grace_seconds=grace,
            queued=queued,
            warn_percent=warn,
            default_grace=default_grace,
        )

    def _check_share(self, name: str, share: Share, limit: Limit) -> None:
        money = limit.daily or {}
        over = [c for c, part in share.daily.items() if c in money and part > money[c]]
        if over or (limit.max_gpus is not None and share.gpus > limit.max_gpus):
            self.notes.append(f"the share of group {name} is above its own limit")

    def _named_limits(self, family: Literal["card", "supplier"]) -> dict[str, Limit]:
        tables = self.plan.cards if family == "card" else self.plan.suppliers
        out: dict[str, Limit] = {}
        for name in self.names[family]:
            table = tables.get(name)
            file = {} if table is None else given_values(table)
            layer = _Layer(family, f"gpu.{family}.{name}", file)
            out[name] = self.limit(layer)
            for more in NAMED_FIELDS[family]:
                if more not in LIMIT_FIELDS:
                    self.row(more, layer)
        return out

    def services(self) -> dict[str, ServiceSettings]:
        out: dict[str, ServiceSettings] = {}
        for name in self.names["service"]:
            layer = _Layer("service", f"gpu.service.{name}", {})
            values = {more: self.row(more, layer) for more in NAMED_FIELDS["service"]}
            if any(value is not None for value in values.values()):
                out[name] = ServiceSettings(**values)
        return out

    def tables(self) -> FleetPlan:
        """The plan with the live values of its cards and the card lists of its groups."""
        cards = {
            name: card.model_copy(update={"max_price_minor": price})
            if (price := self.live.get(f"gpu.card.{name}.max_price_minor")) is not None
            else card
            for name, card in self.plan.cards.items()
        }
        groups = dict(self.plan.groups)
        for name in self.names["group"]:
            listed = self.pick("cards", (self.group_layer(name),)).value
            if listed is None:
                continue
            group = groups.get(name) or Group(name=name)
            full = expand_cards(self.plan.card_sets, listed)
            groups[name] = group.model_copy(update={"cards": full})
        return self.plan.model_copy(update={"cards": cards, "groups": groups})

    def effective(self) -> FleetPlan:
        plan = self.tables()
        shapes = dict(plan.shapes)
        users = Counter(pool.shape for pool in plan.pools.values())
        pools: dict[str, Pool] = {}
        for name, raw in plan.pools.items():
            pool, shape = self._pool(plan, raw)
            if raw.shape is None or (shape != plan.shapes[raw.shape] and users[raw.shape] > 1):
                shape = shape.model_copy(update={"name": _free_name(name, shapes)})
            shapes[shape.name] = shape
            if pool.shape != shape.name:
                pool = pool.model_copy(update={"shape": shape.name})
            pools[name] = pool
        return plan.model_copy(update={"shapes": shapes, "pools": pools})

    def _pool(self, plan: FleetPlan, raw: Pool) -> tuple[Pool, Shape]:
        """The effective pool, and its effective shape under the name of its shape of the plan."""
        base = None if raw.shape is None else plan.shapes[raw.shape]
        own = _Layer("pool", f"gpu.pool.{raw.name}", given_values(raw))
        group = self.group_layer(raw.group)
        layers = (own, *(() if base is None else (_shape_layer(base),)), group, self.defaults)
        cards = self.pick("cards", (own, group))
        self.rows.append(cards)
        found: dict[str, ResolvedValue] = {}
        for name in (*SHARED_FIELDS, *FILE_FIELDS, "gpus"):
            found[name] = self.pick(name, layers)
            self.rows.append(found[name])
        self.row("services", own)
        update = {name: self.row(name, own) for name in OWN_FIELDS}
        update.update({name: found[name].value for name in POOL_FIELDS})
        if update["min"] > update["max"]:
            self.notes.append(
                f"pool {raw.name}: min {update['min']} is above max {update['max']}; max wins"
            )
            update["min"] = update["max"]
        if found["suppliers"].level == "pool":
            update["suppliers"] = found["suppliers"].value
        if cards.value is not None:
            update["cards"] = self._pool_cards(plan, raw, cards.value)
        pool = _changed(raw, update)
        narrowed = cards.level == "pool"
        return pool, _shape_of(plan, pool, base, found, card_names=not narrowed)

    def _pool_cards(
        self, plan: FleetPlan, raw: Pool, listed: tuple[str, ...]
    ) -> tuple[str, ...]:
        """The card types of the pool inside the list of its group. A card outside it stays out."""
        full = expand_cards(plan.card_sets, listed)
        allowed = allowed_cards(plan, raw.model_copy(update={"cards": full})) or ()
        outside = [card for card in full if card not in allowed]
        if outside:
            self.notes.append(
                f"pool {raw.name}: {', '.join(outside)} left out, outside the cards of group "
                f"{raw.group}"
            )
        return allowed


def _amounts(value: Mapping[str, int] | str | None) -> Mapping[str, int] | None:
    return value if isinstance(value, Mapping) and value else None


def _count(value: int | str | None) -> int | None:
    return value if isinstance(value, int) else None


def _changed[M: (Pool, Shape)](model: M, update: Mapping[str, Any]) -> M:
    """``model`` with the values of ``update`` that differ, or ``model`` itself."""
    changes = {name: value for name, value in update.items() if getattr(model, name) != value}
    return model.model_copy(update=changes) if changes else model


def _shape_layer(shape: Shape) -> _Layer:
    """The values that the shape sets. Its price is per machine, and the chain holds the price of
    one GPU hour, rounded down."""
    file = {**given_values(shape), "max_price_minor": shape.max_price_minor // shape.gpus}
    return _Layer("shape", f"gpu.shape.{shape.name}", file)


def _shape_of(
    plan: FleetPlan,
    pool: Pool,
    base: Shape | None,
    found: Mapping[str, ResolvedValue],
    *,
    card_names: bool,
) -> Shape:
    """The effective shape of ``pool``. ``card_names`` keeps the names and the VRAM of the shape;
    without it, the cards of the pool replace them."""
    gpus: int = found["gpus"].value
    update: dict[str, Any] = {name: found[name].value for name in SHAPE_FIELDS}
    update["command"] = update["command"].replace("{pool}", pool.name)
    update["gpus"] = gpus
    # The pool holds its own image and suppliers, so the shape takes those of the levels behind.
    for name in ("image", "suppliers"):
        if found[name].level in ("group", "defaults"):
            update[name] = found[name].value
    cards = None if pool.cards is None else [plan.cards[name] for name in pool.cards]
    price = found["max_price_minor"]
    cap: int | None
    if base is not None and price.level == "shape":
        cap = base.max_price_minor
    else:
        cap = None if price.value is None else price.value * gpus
    if cards is not None:
        top = max((card.max_price_minor for card in cards), default=0) * gpus
        cap = top if cap is None else min(cap, top)
    update["max_price_minor"] = cap or 0
    floor = min((vram_floor(card) for card in cards or ()), default=1)
    if base is None:
        return Shape.model_validate({"name": pool.name, "vram_gb": floor, **update})
    if not card_names and cards:
        update.update(gpu_names=(), vram_gb=floor)
    return _changed(base, update)


def _free_name(name: str, taken: Collection[str]) -> str:
    """``name``, or ``name`` with the first free number behind it."""
    if name not in taken:
        return name
    number = 2
    while f"{name[:36]}-{number}" in taken:
        number += 1
    return f"{name[:36]}-{number}"


def resolve(
    plan: FleetPlan,
    file: FileLimits,
    live: Mapping[str, Any],
    *,
    suppliers: Collection[str] = (),
) -> Resolved:
    """The effective plan and limits of ``plan`` with the ``live`` values.

    ``suppliers`` names the configured drivers, so a live value can name one that the plan does
    not. A live value that breaks a rule is left out with a note."""
    resolver = _Resolver(plan, file, live, suppliers)
    limits = resolver.limits()
    effective = resolver.effective()
    services = resolver.services()
    return Resolved(
        plan=effective,
        limits=limits,
        values=tuple(resolver.rows),
        unused=resolver.unused,
        notes=tuple(dict.fromkeys(resolver.notes)),
        services=services,
    )

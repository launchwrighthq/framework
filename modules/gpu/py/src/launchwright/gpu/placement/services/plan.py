"""The fleet plan as data: shapes and pools, from TOML.

```toml
[shapes.a100-80]
vram-gb = 80                       # or vramGb; snake case works too
gpu-names = ["NVIDIA A100 80GB PCIe"]
max-price-minor = 250              # per hour, in minor units of currency
currency = "USD"
suppliers = ["runpod", "vast"]     # the order that placement tries
image = "ghcr.io/acme/gpu@sha256:..."

[pools.speech]
shape = "a100-80"
services = ["speech.transcribe"]   # job kinds that the hosts of the pool run
min = 0
max = 2
warm = 0                           # copies kept up with no demand
batch = 1                          # calls per host at once
rent-after-seconds = 30            # a call waits this long before a rent
idle-seconds = 600                 # a host with no call this long is released
base = "0123456789ab"              # optional: the gpu-image base half; a host on another drains
code = "ba9876543210"              # optional: the code half; a host on the base takes the overlay

[models."speech.transcribe"]       # optional: copies of this service go into free VRAM
vram-mb = 30000                    # the VRAM of one copy
per-copy = 1                       # calls that one copy serves at once
max-copies = 2
warm = 0                           # copies kept loaded with no demand
priority = 0                       # a higher priority may evict a lower one
load-seconds = 60
```

A service with a ``models`` entry runs as model copies: the runner places its copies with
``plan_copies`` and rents a host only for a copy that finds no room.
"""

from __future__ import annotations

import tomllib
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from pydantic.alias_generators import to_camel

from ...budget.services.limits import DEFAULT_GROUP, Mode
from ...fleet.drivers.gpu_provider.contract import EnvPolicy, Shape
from ...services.names import service_key
from .cards import CardType, check_cards
from .groups import (
    NAME,
    TABLE,
    Defaults,
    Group,
    MachineValues,
    SupplierLimits,
    allowed_cards,
    check_groups,
)

#: The tables of the plan whose entries have a name.
PLAN_TABLES = ("shapes", "pools", "models", "cards", "card_sets", "groups", "suppliers")

#: A content-hash half of a ``gpu-image`` tag.
HALF = r"^[0-9a-f]{12}$"


class PoolVariant(BaseModel):
    """The image, base and code of a pool for an untrusted provider. A missing field takes the
    value of the pool."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    image: str | None = None
    base: str | None = Field(default=None, pattern=HALF)
    code: str | None = Field(default=None, pattern=HALF)


class Pool(MachineValues):
    """A pool of machines. A machine value that the pool does not set comes from its shape, its
    group or the defaults, and ``resolve`` writes it into the shape."""

    name: str = Field(pattern=NAME)
    #: None: the machine comes from the cards of the pool or of its group.
    shape: str | None = None
    group: str = DEFAULT_GROUP
    #: Replaces the GPU count of the shape.
    gpus: int | None = Field(default=None, ge=1, le=16)
    #: Card types and card sets. It narrows the list of the group. None keeps that list.
    cards: tuple[str, ...] | None = None
    #: The machines of the pool claim no job without a group.
    own_jobs_only: bool = False
    mode: Mode = "run"
    services: tuple[str, ...] = Field(min_length=1)
    min: int = Field(default=0, ge=0)
    max: int = Field(default=1, ge=0)
    warm: int = Field(default=0, ge=0)
    batch: int = Field(default=1, ge=1)
    rent_after_seconds: float = Field(default=30.0, ge=0)
    idle_seconds: float = Field(default=600.0, ge=0)
    #: More host env. An untrusted host gets none of it.
    env: dict[str, str] = Field(default_factory=dict)
    #: The ``gpu-image`` base half ``B`` of the pool. A host that reports another base drains,
    #: and the fleet rents its replacement.
    base: str | None = Field(default=None, pattern=HALF)
    #: The ``gpu-image`` code half ``C`` of the pool. A host on the base of the pool that
    #: reports another code takes the overlay of this code.
    code: str | None = Field(default=None, pattern=HALF)
    #: Replaces the suppliers of the shape for this pool. Empty keeps the list of the shape.
    suppliers: tuple[str, ...] = ()
    #: The image, base and code that an untrusted provider rents, for example a bytecode image.
    untrusted: PoolVariant | None = None
    #: Replaces ``watchdog.readyDeadlineSeconds`` for this pool, because large weights load
    #: longer. 0 turns the rule off. None keeps the setting.
    ready_deadline_seconds: float | None = Field(default=None, ge=0)

    def variant(self, trust: EnvPolicy) -> Pool:
        """The pool with the image, base and code of ``trust``."""
        if trust == "trusted" or self.untrusted is None:
            return self
        override = self.untrusted.model_dump(exclude_none=True)
        return self.model_copy(update=override)

    def other_base(self, base: str | None) -> bool:
        """True when a host that reports ``base`` runs another base than the pool names."""
        return self.base is not None and base is not None and base != self.base

    def overlay_code(self, base: str | None, code: str | None) -> str | None:
        """The code that a host on ``base`` with ``code`` must take, or None."""
        if self.code is None or code is None or code == self.code or self.other_base(base):
            return None
        return self.code

    @model_validator(mode="after")
    def _bounds(self) -> Pool:
        if self.min > self.max:
            raise ValueError("min is above max")
        return self


class ModelSpec(BaseModel):
    """The copy of one model service: its VRAM and the copy rules of ``ServiceAsk``. ``name`` is
    the service (job kind)."""

    model_config = TABLE

    name: str
    vram_mb: int = Field(ge=1)
    per_copy: int = Field(default=1, ge=1)
    max_copies: int = Field(default=1, ge=1)
    warm: int = Field(default=0, ge=0)
    priority: int = 0
    load_seconds: float = Field(default=60.0, ge=0)


class FleetPlan(BaseModel):
    """The tables of the plan by name. Every pool names a shape of the plan or has cards, and every
    model is a service of a pool. ``resolve`` builds the shape of a pool that has only cards."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    shapes: dict[str, Shape] = {}
    pools: dict[str, Pool] = {}
    models: dict[str, ModelSpec] = {}
    defaults: Defaults = Defaults()
    cards: dict[str, CardType] = {}
    #: A short name for several card types.
    card_sets: dict[str, tuple[str, ...]] = {}
    groups: dict[str, Group] = {}
    #: The limits per supplier, by driver name.
    suppliers: dict[str, SupplierLimits] = {}

    @model_validator(mode="before")
    @classmethod
    def _names(cls, data: Any) -> Any:
        if not isinstance(data, Mapping):
            return data
        out = _tables(data)
        for key in PLAN_TABLES:
            table = out.get(key) or {}
            if isinstance(table, Mapping):
                out[key] = {
                    name: {"name": name, **_dashes(value)} if isinstance(value, Mapping) else value
                    for name, value in table.items()
                }
        if isinstance(out.get("defaults"), Mapping):
            out["defaults"] = _dashes(out["defaults"])
        return out

    @model_validator(mode="after")
    def _links(self) -> FleetPlan:
        check_cards(self.cards)
        check_groups(self)
        for pool in self.pools.values():
            if pool.shape is not None and pool.shape not in self.shapes:
                raise ValueError(f"pool {pool.name} names no shape {pool.shape!r}")
            if pool.shape is None and allowed_cards(self, pool) is None:
                raise ValueError(f"pool {pool.name} names no shape and has no cards")
        services = self.services()
        for model in self.models.values():
            if model.name not in services:
                raise ValueError(f"model {model.name} is a service of no pool")
        keys: dict[str, str] = {}
        for service in services:
            key = service_key(service)
            if keys.setdefault(key, service) != service:
                raise ValueError(f"services {keys[key]} and {service} share the settings key {key}")
        return self

    def services(self) -> tuple[str, ...]:
        """Every service of the pools, once, in plan order."""
        return tuple(dict.fromkeys(s for pool in self.pools.values() for s in pool.services))

    def pool(self, name: str) -> Pool:
        found = self.pools.get(name)
        if found is None:
            raise LaunchwrightError(
                "gpu.plan.pool",
                f"the fleet plan has no pool {name}",
                context={"pool": name, "known": sorted(self.pools)},
            )
        return found

    def shape_of(self, pool: Pool) -> Shape:
        """The shape of ``pool``. A pool with no shape gets one from ``resolve``."""
        if pool.shape is None:
            raise LaunchwrightError(
                "gpu.plan.unresolved",
                f"pool {pool.name} has no shape until resolve builds it from its cards",
                context={"pool": pool.name},
            )
        return self.shapes[pool.shape]

    def host_vram_mb(self, pool: Pool) -> int:
        """The VRAM of one host of the pool shape, in MB (1 GB is 1000 MB)."""
        shape = self.shape_of(pool)
        return shape.vram_gb * shape.gpus * 1000

    def pool_of_service(self, service: str, group: str | None = None) -> Pool | None:
        """The first pool, in plan order, that takes the jobs of ``service``: a pool of ``group``,
        or with no group a pool that is not ``own_jobs_only``."""
        return next(
            (
                pool
                for pool in self.pools.values()
                if service in pool.services
                and (not pool.own_jobs_only if group is None else pool.group == group)
            ),
            None,
        )

    def used_suppliers(self) -> tuple[str, ...]:
        """Every supplier that a pool can rent from, sorted: each needs a driver and its key."""
        lists = (
            self.defaults.suppliers,
            *(group.suppliers for group in self.groups.values()),
            *(shape.suppliers for shape in self.shapes.values()),
            *(pool.suppliers for pool in self.pools.values()),
        )
        return tuple(sorted({name for names in lists for name in names or ()}))

    def known_suppliers(self) -> tuple[str, ...]:
        """The used suppliers and those that a card or a limit names, sorted."""
        named = {name for card in self.cards.values() for name in card.names}
        return tuple(sorted({*self.used_suppliers(), *self.suppliers, *named}))


def _tables(data: Mapping[str, Any]) -> dict[str, Any]:
    """The tables of ``data`` with ``card-sets`` and ``cardSets`` as ``card_sets``."""
    return {"card_sets" if k in ("card-sets", "cardSets") else k: v for k, v in data.items()}


def _dashes(table: Mapping[str, Any]) -> dict[str, Any]:
    """TOML keys may use dashes: ``vram-gb`` reads as ``vram_gb``."""
    return {k.replace("-", "_"): v for k, v in table.items()}


def parse_plan(data: Mapping[str, Any], *, source: str = "fleet plan") -> FleetPlan:
    try:
        return FleetPlan.model_validate(dict(data))
    except ValidationError as error:
        problems = [
            f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}"
            for e in error.errors(include_input=False, include_url=False)
        ]
        raise LaunchwrightError(
            "gpu.plan.invalid",
            f"{source} is invalid: {problems[0]}",
            context={"problems": problems, "source": source},
        ) from error


def load_plan(path: str | Path) -> FleetPlan:
    target = Path(path)
    try:
        data = tomllib.loads(target.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError) as error:
        raise LaunchwrightError(
            "gpu.plan.invalid",
            f"cannot read the fleet plan {target}",
            context={"path": str(target)},
        ) from error
    return parse_plan(data, source=str(target))


def merge_plans(
    file: FleetPlan | None, inline: Mapping[str, Any], *, source: str = "gpu.plan"
) -> FleetPlan:
    """The plan of ``planFile`` with the inline ``plan`` on top of it.

    An inline entry replaces the entry of the same name. ``defaults`` merges field by field. The
    result knows which values were given, so the other values still inherit."""
    merged = {} if file is None else file.model_dump(exclude_unset=True)
    for key, table in _tables(inline).items():
        if isinstance(table, Mapping):
            entries = _field_names(table) if key == "defaults" else table
            merged[key] = {**merged.get(key, {}), **entries}
        elif table is not None:
            merged[key] = table
    return parse_plan(merged, source=source)


def _field_names(defaults: Mapping[str, Any]) -> dict[str, Any]:
    """``defaults`` by field name, so each value replaces that of the file."""
    names = {to_camel(field): field for field in Defaults.model_fields}
    return {names.get(key, key): value for key, value in _dashes(defaults).items()}

"""The tables of the plan that several pools share: the defaults, the groups and the limits.

A value that a table does not set is None. ``given_values`` gives the values that a table sets, so
an unset value inherits and an empty list replaces.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import TYPE_CHECKING, Annotated, Any, Literal

from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from ...budget.services.limits import DEFAULT_GROUP, OTHER_CARD, Mode

if TYPE_CHECKING:
    from .plan import FleetPlan, Pool

NAME = r"^[a-z0-9][a-z0-9-]{0,40}$"
TABLE = ConfigDict(extra="forbid", frozen=True, alias_generator=to_camel, populate_by_name=True)

Name = Annotated[str, Field(pattern=NAME)]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]
Count = Annotated[int, Field(strict=True, ge=0)]
Seconds = Annotated[float, Field(strict=True, ge=0, allow_inf_nan=False)]
Ratio = Annotated[float, Field(strict=True, ge=0, le=1)]
Flag = Annotated[bool, Field(strict=True)]
#: Minor units per currency, for example ``{"USD": 5000}`` for 50 dollars.
Amounts = dict[Currency, Count]
#: ``none`` removes an inherited limit.
DailyLimit = Amounts | Literal["none"]
GpuLimit = Count | Literal["none"]
Queued = Literal["wait", "fail"]
Order = Literal["listed", "price"]


class MachineValues(BaseModel):
    """The filter and the setup of a machine. ``max_price_minor`` is per GPU hour."""

    model_config = TABLE

    order: Order | None = None
    max_price_minor: Count | None = None
    #: An empty list means any country.
    geolocation: tuple[str, ...] | None = None
    min_reliability: Ratio | None = None
    min_inet_down_mbps: Count | None = None
    spot: Flag | None = None
    image: str | None = None
    #: ``{pool}`` becomes the name of the pool.
    command: str | None = None
    disk_gb: int | None = Field(default=None, ge=1, le=10_000)
    cuda_versions: tuple[str, ...] | None = None
    min_driver: str | None = None
    min_ram_per_gpu_gb: int | None = Field(default=None, ge=1)
    currency: Currency | None = None


class LimitValues(BaseModel):
    """The limit of a card type or a supplier."""

    model_config = TABLE

    name: str
    mode: Mode | None = None
    daily: DailyLimit | None = None
    max_gpus: GpuLimit | None = None


class SupplierLimits(LimitValues):
    """``[suppliers.<driver name>]``."""


class Defaults(MachineValues):
    """``[defaults]``: the values that a group inherits. It holds no cards."""

    suppliers: tuple[str, ...] | None = None
    idle_seconds: Seconds | None = None
    rent_after_seconds: Seconds | None = None
    ready_deadline_seconds: Seconds | None = None
    #: The limit of each group, not a shared amount.
    daily: DailyLimit | None = None
    max_gpus: GpuLimit | None = None
    grace_seconds: Seconds | None = None
    queued: Queued | None = None


class Group(Defaults):
    """``[groups.<name>]``. ``cards`` holds card types and card sets, and it is an allow list."""

    name: Name
    cards: tuple[str, ...] | None = None
    mode: Mode | None = None
    share_daily: Amounts | None = None
    share_gpus: Count | None = None


def given_values(table: BaseModel) -> dict[str, Any]:
    """The values that ``table`` sets. An empty ``suppliers`` list counts as not set."""
    values = {field: getattr(table, field) for field in table.model_fields_set}
    return {
        field: value
        for field, value in values.items()
        if value is not None and not (field == "suppliers" and not value)
    }


def expand_cards(sets: Mapping[str, tuple[str, ...]], names: Iterable[str]) -> tuple[str, ...]:
    """The card types of a ``cards`` list, each card set replaced by its card types."""
    out: dict[str, None] = {}
    for name in names:
        out.update(dict.fromkeys(sets.get(name, (name,))))
    return tuple(out)


def allowed_cards(plan: FleetPlan, pool: Pool) -> tuple[str, ...] | None:
    """The card types that a machine of ``pool`` may have. None: any card. Empty: no card is
    left, so the pool rents nothing."""
    group = plan.groups.get(pool.group)
    listed = None
    if group is not None and group.cards is not None:
        listed = expand_cards(plan.card_sets, group.cards)
    if pool.cards is None:
        return listed
    own = expand_cards(plan.card_sets, pool.cards)
    return own if listed is None else tuple(card for card in own if card in listed)


def check_groups(plan: FleetPlan) -> None:
    """Refuse a card list, a card set or a group that does not fit the plan. Raise ``ValueError``,
    and ``gpu.group.no_cards`` for a named group with no card."""
    clash = sorted(set(plan.cards) & set(plan.card_sets))
    if clash:
        raise ValueError(f"{clash[0]} is a card and a card set")
    if OTHER_CARD in plan.cards or OTHER_CARD in plan.card_sets:
        raise ValueError(f"the card name {OTHER_CARD!r} is for machines that match no card")
    for name, cards in plan.card_sets.items():
        _check_list(plan.cards, cards, f"card set {name}")
    known = {*plan.cards, *plan.card_sets}
    for group in plan.groups.values():
        if group.name != DEFAULT_GROUP and not group.cards:
            raise LaunchwrightError(
                "gpu.group.no_cards",
                f"group {group.name} names no card; list its card types in cards",
                context={"group": group.name},
            )
        if group.cards is not None:
            _check_list(known, group.cards, f"group {group.name}")
    for pool in plan.pools.values():
        if pool.group != DEFAULT_GROUP and pool.group not in plan.groups:
            raise ValueError(f"pool {pool.name} names no group {pool.group!r}")
        if pool.cards is not None:
            _check_list(known, pool.cards, f"pool {pool.name}")
            _check_inside(plan, pool, pool.cards)


def _check_list(known: Iterable[str], names: tuple[str, ...], owner: str) -> None:
    if not names:
        raise ValueError(f"{owner} has an empty card list")
    unknown = sorted(set(names) - set(known))
    if unknown:
        raise ValueError(f"{owner} names no card {unknown[0]!r}")


def _check_inside(plan: FleetPlan, pool: Pool, cards: tuple[str, ...]) -> None:
    allowed = allowed_cards(plan, pool) or ()
    outside = [card for card in expand_cards(plan.card_sets, cards) if card not in allowed]
    if outside:
        raise ValueError(f"pool {pool.name} names {outside[0]}, a card outside group {pool.group}")

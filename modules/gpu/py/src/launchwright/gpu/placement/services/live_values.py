"""The live ``gpu.*`` values that apply to a plan.

``read_live`` sorts the values of a ``LiveSource``. A value that breaks a rule is left out with a
note, and a value whose group, pool, card, supplier or service is not in the plan is unused. It
never raises, so one bad value never stops the fleet.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from typing import Annotated, Any

from pydantic import Field, TypeAdapter, ValidationError

from ...budget.services.limits import DEFAULT_GROUP, Mode
from ...services.names import NAMED_FIELDS, PLAIN_FIELDS, service_key
from .groups import (
    Amounts,
    Count,
    DailyLimit,
    Flag,
    GpuLimit,
    Order,
    Queued,
    Ratio,
    Seconds,
)
from .plan import FleetPlan

Positive = Annotated[int, Field(strict=True, ge=1)]
#: The most is the one of the key in ``keys.py``.
Copies = Annotated[int, Field(strict=True, ge=1, le=16)]
Percent = Annotated[int, Field(strict=True, ge=1, le=100)]
Timeout = Annotated[float, Field(strict=True, gt=0, allow_inf_nan=False)]
Names = Annotated[tuple[str, ...], Field(min_length=1)]

FIELD_TYPES: Mapping[str, TypeAdapter[Any]] = {
    "mode": TypeAdapter(Mode),
    "daily": TypeAdapter(DailyLimit),
    "max_gpus": TypeAdapter(GpuLimit),
    "grace_seconds": TypeAdapter(Seconds),
    "queued": TypeAdapter(Queued),
    "warn_percent": TypeAdapter(Percent),
    "share_daily": TypeAdapter(Amounts),
    "share_gpus": TypeAdapter(Count),
    "cards": TypeAdapter(Names),
    "suppliers": TypeAdapter(Names),
    "order": TypeAdapter(Order),
    "max_price_minor": TypeAdapter(Count),
    "idle_seconds": TypeAdapter(Seconds),
    "rent_after_seconds": TypeAdapter(Seconds),
    "ready_deadline_seconds": TypeAdapter(Seconds),
    "geolocation": TypeAdapter(tuple[str, ...]),
    "min_reliability": TypeAdapter(Ratio),
    "min_inet_down_mbps": TypeAdapter(Count),
    "spot": TypeAdapter(Flag),
    "min": TypeAdapter(Count),
    "max": TypeAdapter(Count),
    "warm": TypeAdapter(Count),
    "batch": TypeAdapter(Positive),
    "copies": TypeAdapter(Copies),
    "ready_seconds": TypeAdapter(Timeout),
    "stall_seconds": TypeAdapter(Timeout),
}


@dataclass(frozen=True)
class LiveValues:
    """``values`` holds the checked values by key."""

    values: Mapping[str, Any]
    unused: tuple[str, ...] = ()
    notes: tuple[str, ...] = ()


def group_names(plan: FleetPlan) -> tuple[str, ...]:
    """The groups of the plan, and ``default`` when a pool belongs to it."""
    names = dict.fromkeys(plan.groups)
    if any(pool.group == DEFAULT_GROUP for pool in plan.pools.values()):
        names[DEFAULT_GROUP] = None
    return tuple(names)


def family_names(plan: FleetPlan, suppliers: Collection[str]) -> Mapping[str, tuple[str, ...]]:
    """The names that the keys of each family can hold."""
    return {
        "group": group_names(plan),
        "pool": tuple(plan.pools),
        "card": tuple(plan.cards),
        "supplier": tuple(sorted({*plan.known_suppliers(), *suppliers})),
        "service": tuple(service_key(service) for service in plan.services()),
    }


def read_live(
    plan: FleetPlan, live: Mapping[str, Any], names: Mapping[str, tuple[str, ...]]
) -> LiveValues:
    """The values of ``live`` that apply to ``plan``. None counts as not set."""
    values: dict[str, Any] = {}
    unused: list[str] = []
    notes: list[str] = []
    for key, raw in sorted(live.items()):
        if raw is None:
            continue
        field = _field_of(key, names)
        if field is None:
            unused.append(key)
            continue
        try:
            value = FIELD_TYPES[field].validate_python(raw)
        except ValidationError as error:
            problem = error.errors(include_input=False, include_url=False)[0]["msg"]
            notes.append(f"{key} is left out: {problem}")
            continue
        unknown = _unknown_names(plan, field, value, names["supplier"])
        if unknown:
            notes.append(f"{key} is left out: the plan does not know {', '.join(unknown)}")
            continue
        values[key] = value
    return LiveValues(values, tuple(unused), tuple(notes))


def _field_of(key: str, names: Mapping[str, tuple[str, ...]]) -> str | None:
    """The field of a key whose family, name and field exist, else None."""
    match key.split("."):
        case ["gpu", family, field] if field in PLAIN_FIELDS.get(family, ()):
            return field
        case ["gpu", family, name, field] if field in NAMED_FIELDS.get(family, ()):
            return field if name in names[family] else None
    return None


def _unknown_names(
    plan: FleetPlan, field: str, value: Any, suppliers: tuple[str, ...]
) -> list[str]:
    if field == "suppliers":
        return sorted(set(value) - set(suppliers))
    if field == "cards":
        return sorted(set(value) - {*plan.cards, *plan.card_sets})
    return []

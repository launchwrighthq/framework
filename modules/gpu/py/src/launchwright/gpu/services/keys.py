"""The ``gpu.*`` settings as keys of module ``config``.

This file needs the extra ``launchwright-gpu[config]``, so no other file imports it at module level.
Each key takes a row of one environment or a global row. The default None means "not set": the plan
file then gives the value.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from launchwright.config import ConfigDocEntry, config_key

from .names import NAMED_FIELDS, PLAIN_FIELDS

SCOPES = ("environment",)

_NULL: dict[str, Any] = {"type": "null"}
_AMOUNTS: dict[str, Any] = {
    "type": "object",
    "propertyNames": {"pattern": "^[A-Z]{3}$"},
    "additionalProperties": {"type": "integer", "minimum": 0},
}
_COUNT: dict[str, Any] = {"type": ["integer", "null"], "minimum": 0}
_POSITIVE: dict[str, Any] = {"type": ["integer", "null"], "minimum": 1}
#: The broker takes at most this many copies of a service on one host.
_COPIES: dict[str, Any] = {**_POSITIVE, "maximum": 16}
_SECONDS: dict[str, Any] = {"type": ["number", "null"], "minimum": 0}
_TIMEOUT: dict[str, Any] = {"type": ["number", "null"], "exclusiveMinimum": 0}
_NAMES: dict[str, Any] = {
    "type": ["array", "null"],
    "items": {"type": "string", "minLength": 1},
    "minItems": 1,
}

#: The JSON Schema and the summary of each field. A money value is in minor units, such as cents.
FIELDS: Mapping[str, tuple[dict[str, Any], str]] = {
    "mode": (
        {"enum": ["run", "hold", "stop", None]},
        "run, hold (rent nothing new) or stop (also end the machines)",
    ),
    "daily": (
        {"anyOf": [_AMOUNTS, {"const": "none"}, _NULL]},
        "The most spend since 00:00 UTC per currency in minor units, or none for no limit",
    ),
    "max_gpus": (
        {"anyOf": [{"type": "integer", "minimum": 0}, {"const": "none"}, _NULL]},
        "The most GPUs at one time, or none for no limit",
    ),
    "grace_seconds": (_SECONDS, "The time that a busy machine gets to finish at a limit"),
    "queued": (
        {"enum": ["wait", "fail", None]},
        "What the waiting jobs do at a limit: wait or fail",
    ),
    "warn_percent": (
        {"type": ["integer", "null"], "minimum": 1, "maximum": 100},
        "The part of a daily limit in percent that sends a warning",
    ),
    "share_daily": (
        {"anyOf": [_AMOUNTS, _NULL]},
        "The part of the environment daily limit that only this group can use",
    ),
    "share_gpus": (_COUNT, "The GPUs of the environment limit that only this group can use"),
    "cards": (_NAMES, "The card types and card sets that a machine may have"),
    "suppliers": (_NAMES, "The suppliers to rent from, in order"),
    "order": (
        {"enum": ["listed", "price", None]},
        "listed tries the suppliers in order, price takes the cheapest offer of all",
    ),
    "max_price_minor": (_COUNT, "The highest price of one GPU hour in minor units"),
    "idle_seconds": (_SECONDS, "A machine with no call for this long is released"),
    "rent_after_seconds": (_SECONDS, "A call waits this long before a machine is rented"),
    "ready_deadline_seconds": (
        _SECONDS,
        "A machine that is not ready this long after its rent is released, 0 turns it off",
    ),
    "geolocation": (
        {"type": ["array", "null"], "items": {"type": "string", "minLength": 1}},
        "The countries of a machine, an empty list means any country",
    ),
    "min_reliability": (
        {"type": ["number", "null"], "minimum": 0, "maximum": 1},
        "The least reliability of a machine, from 0 to 1",
    ),
    "min_inet_down_mbps": (_COUNT, "The least download speed of a machine in Mbit per second"),
    "spot": ({"type": ["boolean", "null"]}, "Rent capacity that the supplier can take back"),
    "min": (_COUNT, "The machines that the pool always keeps"),
    "max": (_COUNT, "The most machines of the pool"),
    "warm": (_COUNT, "The machines that the pool keeps with no demand"),
    "batch": (_POSITIVE, "The calls of one machine at once"),
    "copies": (_COPIES, "The copies of the service on one machine"),
    "ready_seconds": (_TIMEOUT, "The time that the service gets to become ready"),
    "stall_seconds": (_TIMEOUT, "A call with no progress for this long is a stalled call"),
}

_OWNERS: Mapping[str, str] = {
    "limit": "of the environment",
    "defaults": "that each group inherits",
    "group": "of the group",
    "pool": "of the pool",
    "card": "of the card type",
    "supplier": "of the supplier",
    "service": "of the service",
}


def _entry(family: str, prefix: str, name: str) -> ConfigDocEntry:
    schema, summary = FIELDS[name]
    return config_key(f"{prefix}.{name}", schema, f"{summary} ({_OWNERS[family]})", scopes=SCOPES)


GPU_KEYS: tuple[ConfigDocEntry, ...] = (
    *(
        _entry(family, f"gpu.{family}", name)
        for family, names in PLAIN_FIELDS.items()
        for name in names
    ),
    *(
        _entry(family, f"gpu.{family}.{{{family}}}", name)
        for family, names in NAMED_FIELDS.items()
        for name in names
    ),
)

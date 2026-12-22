"""The names of the ``gpu.*`` settings: the fields of each family, and the key of a service.

``keys.py`` declares the settings for module ``config`` from these tables, and the resolver of the
plan reads the live values by them. This file imports no other module of the framework.
"""

from __future__ import annotations

from collections.abc import Mapping

#: The values that the defaults, a group and a pool can each set.
SHARED_FIELDS = (
    "suppliers",
    "order",
    "max_price_minor",
    "idle_seconds",
    "rent_after_seconds",
    "ready_deadline_seconds",
    "geolocation",
    "min_reliability",
    "min_inet_down_mbps",
    "spot",
)
LIMIT_FIELDS = ("mode", "daily", "max_gpus")
#: The limits of a group that the defaults can set for each group.
GROUP_LIMIT_FIELDS = ("daily", "max_gpus", "grace_seconds", "queued")

#: The fields of ``gpu.limit.<field>`` and ``gpu.defaults.<field>``.
PLAIN_FIELDS: Mapping[str, tuple[str, ...]] = {
    "limit": (*LIMIT_FIELDS, "grace_seconds", "queued", "warn_percent"),
    "defaults": (*SHARED_FIELDS, *GROUP_LIMIT_FIELDS),
}
#: The fields of the families whose keys hold a name: ``gpu.<family>.<name>.<field>``.
NAMED_FIELDS: Mapping[str, tuple[str, ...]] = {
    "group": (
        "cards",
        *SHARED_FIELDS,
        "mode",
        *GROUP_LIMIT_FIELDS,
        "share_daily",
        "share_gpus",
    ),
    "pool": ("cards", *SHARED_FIELDS, "mode", "min", "max", "warm", "batch"),
    "card": (*LIMIT_FIELDS, "max_price_minor"),
    "supplier": LIMIT_FIELDS,
    "service": ("copies", "ready_seconds", "stall_seconds"),
}


def service_key(service: str) -> str:
    """The name of a service in a settings key: ``text.chat`` gives ``text-chat``."""
    return service.replace(".", "-")

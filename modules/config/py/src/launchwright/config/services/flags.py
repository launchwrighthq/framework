"""Feature flags with the same bucket and the same rule as the TS ``Flags`` of the config module.

A flag is a config key whose value is ``{"enabled": bool, "rollout"?: ...}``. The rollout is
``{"by": "tenant" | "user", "percent": 0..100}`` or ``{"allow": [ids]}``. The bucket of a subject
is the first 4 bytes of sha256(``key:subject``) (UTF-8), big-endian, mod 10000.
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from launchwright.kernel import LaunchwrightError

if TYPE_CHECKING:
    from launchwright.config.services.reader import ConfigReader

FLAG_BUCKETS = 10_000
"""The number of buckets. A percent ``p`` turns on the buckets below ``p * 100``."""


@dataclass(frozen=True)
class FlagActor:
    """Who asks. A percent rollout reads ``user_id`` or ``tenant_id``."""

    user_id: str | None = None
    tenant_id: str | None = None


def flag_bucket(key: str, subject_id: str) -> int:
    """The stable bucket of ``subject_id`` for flag ``key``, 0 to 9999."""
    digest = hashlib.sha256(f"{key}:{subject_id}".encode()).digest()
    return int.from_bytes(digest[:4], "big") % FLAG_BUCKETS


def _is_flag_value(value: Any) -> bool:
    return isinstance(value, Mapping) and isinstance(value.get("enabled"), bool)


def flag_on(key: str, value: Mapping[str, Any], actor: FlagActor) -> bool:
    """True when ``value`` turns flag ``key`` on for ``actor``.

    A percent rollout without the id of its subject is off.
    """
    if not value["enabled"]:
        return False
    rollout = value.get("rollout")
    if rollout is None:
        return True
    if "allow" in rollout:
        allow = rollout["allow"]
        ids = (actor.user_id, actor.tenant_id)
        return any(i is not None and i != "" and i in allow for i in ids)
    subject = actor.user_id if rollout["by"] == "user" else actor.tenant_id
    if not subject:
        return False
    percent: float = rollout["percent"]
    return flag_bucket(key, subject) < percent * 100


class Flags:
    """Reads the flags of one ``ConfigReader``: ``reader.flags.enabled(key, actor)``."""

    def __init__(self, reader: ConfigReader) -> None:
        self._reader = reader

    def enabled(self, key: str, actor: FlagActor | None = None) -> bool:
        """True when flag ``key`` is on for ``actor``.

        The value in force comes from the machine, tenant or global row, else the default. An
        invalid stored value is off. Raises ``config.flag.unknown`` for a key whose value is not a
        flag value, and ``config.key.unknown`` for a key that is not in the document.
        """
        who = actor or FlagActor()
        entry = self._reader.entry(key)
        if not _is_flag_value(entry.default):
            raise LaunchwrightError(
                "config.flag.unknown",
                f'Config key "{key}" is not a flag. Declare it with defineFlag().',
                context={"key": key},
            )
        if self._reader.invalid_row(key, who.tenant_id) is not None:
            return False
        value = self._reader.get(key, tenant_id=who.tenant_id)
        if not _is_flag_value(value):
            return False
        return flag_on(key, value, who)

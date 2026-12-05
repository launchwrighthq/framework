"""The actor of an API key, over the ``api_keys`` table of ``api``.

The rules are those of the TS ``ApiKeyService.verify``, without the ``last_used_at`` write:

- A key has the format of config ``api.keys`` (``ApiKeyFormat``). The default is ``lw_``, 12
  lookup characters and 32 secret characters (base64url). The row is found by ``prefix``, the
  prefix and the lookup characters.
- The table holds the SHA-256 hex of the whole key. The compare is ``safe_equal``.
- A revoked key or a key whose ``expires_at`` is not in the future gives None.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from launchwright.kernel import Actor, LaunchwrightError, SystemClock, safe_equal
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

API_KEY = re.compile(r"^lw_[A-Za-z0-9_-]{44}$")
"""The default key format, as ``API_KEY`` of the TS ``api`` module."""

_ALPHABET_CLASS = {"base62": "[A-Za-z0-9]", "base64url": "[A-Za-z0-9_-]"}


@dataclass(frozen=True)
class ApiKeyFormat:
    """The key format of config ``api.keys``, as ``KeyFormat`` of the TS ``api`` module.

    ``pattern`` replaces the expression of the other fields. Its group 1 is the stored lookup part.
    """

    prefix: str = "lw_"
    lookup_length: int = 12
    separator: str = ""
    secret_length: int = 32
    alphabet: str = "base64url"
    pattern: str | None = None

    @classmethod
    def from_config(cls, keys: Mapping[str, Any]) -> ApiKeyFormat:
        """The format of the ``api.keys`` section, in the camel case of the TS config."""
        default = cls()
        alphabet = str(keys.get("alphabet", default.alphabet))
        if alphabet not in _ALPHABET_CLASS:
            raise LaunchwrightError(
                "auth.api_key.format",
                f"api.keys.alphabet is {alphabet!r}; use base64url or base62",
            )
        pattern = keys.get("pattern")
        return cls(
            prefix=str(keys.get("prefix", default.prefix)),
            lookup_length=int(keys.get("lookupLength", default.lookup_length)),
            separator=str(keys.get("separator", default.separator)),
            secret_length=int(keys.get("secretLength", default.secret_length)),
            alphabet=alphabet,
            pattern=None if pattern is None else str(pattern),
        )

    def expression(self) -> re.Pattern[str]:
        if self.pattern is not None:
            return re.compile(self.pattern)
        chars = _ALPHABET_CLASS[self.alphabet]
        lookup = f"{re.escape(self.prefix)}{chars}{{{self.lookup_length}}}"
        secret = f"{chars}{{{self.secret_length}}}"
        return re.compile(f"^({lookup}){re.escape(self.separator)}{secret}$")

    def lookup(self, key: str) -> str | None:
        """The stored lookup part of ``key``, or None when the key does not match the format."""
        found = self.expression().search(key)
        return None if found is None else found.group(1)


@dataclass(frozen=True)
class ApiKeyActor(Actor):
    """The actor of an API key: ``via`` is ``api-key``, with the scopes and the key id."""

    scopes: tuple[str, ...] = ()
    key_id: str | None = None


def _keys_table(name: str) -> sa.Table:
    stamp = sa.DateTime(timezone=True)
    uuid = postgresql.UUID(as_uuid=False)
    return sa.Table(
        name,
        sa.MetaData(),
        sa.Column("id", uuid, primary_key=True),
        sa.Column("tenant_id", uuid),
        sa.Column("user_id", sa.Text),
        sa.Column("prefix", sa.Text),
        sa.Column("hash", sa.Text),
        sa.Column("scopes", postgresql.JSONB),
        sa.Column("expires_at", stamp, nullable=True),
        sa.Column("revoked_at", stamp, nullable=True),
    )


async def verify_api_key(
    session: AsyncSession,
    key: str,
    *,
    table: str = "api_keys",
    now: datetime | None = None,
    key_format: ApiKeyFormat | None = None,
) -> ApiKeyActor | None:
    """The actor of a live API key, or None for a malformed, unknown, revoked or expired key.

    ``table`` is ``db.tables.api.keys`` of the config, and ``key_format`` is
    ``ApiKeyFormat.from_config`` of config ``api.keys``. It never writes. The actor has
    ``via='api-key'``, the scopes of the key and its id in ``key_id``.
    """
    lookup = (key_format or ApiKeyFormat()).lookup(key)
    if lookup is None:
        return None
    at = now or SystemClock().now()
    k = _keys_table(table).c
    query = sa.select(
        k.id, k.tenant_id, k.user_id, k.hash, k.scopes, k.expires_at, k.revoked_at
    ).where(k.prefix == lookup)
    row = (await session.execute(query.limit(1))).first()
    stored = hashlib.sha256(key.encode("utf-8")).hexdigest()
    if row is None or not safe_equal(str(row.hash), stored):
        return None
    if row.revoked_at is not None:
        return None
    if row.expires_at is not None and row.expires_at <= at:
        return None
    return ApiKeyActor(
        user_id=str(row.user_id),
        tenant_id=str(row.tenant_id),
        via="api-key",
        scopes=tuple(str(s) for s in row.scopes or []),
        key_id=str(row.id),
    )

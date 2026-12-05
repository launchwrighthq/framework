"""The actor of an ``lw_`` API key, over the ``api_keys`` table of ``api``.

The rules are those of the TS ``ApiKeyService.verify``, without the ``last_used_at`` write:

- A key is ``lw_``, 12 lookup characters and 32 secret characters (base64url). The row is found
  by ``prefix`` (``lw_`` and the lookup characters).
- The table holds the SHA-256 hex of the whole key. The compare is ``safe_equal``.
- A revoked key or a key whose ``expires_at`` is not in the future gives None.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from datetime import datetime

import sqlalchemy as sa
from launchwright.kernel import Actor, SystemClock, safe_equal
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

API_KEY = re.compile(r"^lw_[A-Za-z0-9_-]{44}$")
PREFIX_LENGTH = 3 + 12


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
    session: AsyncSession, key: str, *, table: str = "api_keys", now: datetime | None = None
) -> ApiKeyActor | None:
    """The actor of a live API key, or None for a malformed, unknown, revoked or expired key.

    ``table`` is ``db.tables.api.keys`` of the config. It never writes. The actor has
    ``via='api-key'``, the scopes of the key and its id in ``key_id``.
    """
    if not API_KEY.match(key):
        return None
    at = now or SystemClock().now()
    k = _keys_table(table).c
    query = sa.select(
        k.id, k.tenant_id, k.user_id, k.hash, k.scopes, k.expires_at, k.revoked_at
    ).where(k.prefix == key[:PREFIX_LENGTH])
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

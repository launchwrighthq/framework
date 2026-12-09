"""The actor of a session token, over the tables that TS writes.

The rules are those of the TS ``SessionService.verify``, without the ``last_seen_at`` write:

- The token is 43 base64url characters. The table holds its SHA-256 hex only.
- A session counts when it is not ended, ``expires_at`` is in the future, ``last_seen_at``
  plus the idle TTL of its kind is in the future, and its user has ``status = 'active'``.
- A ``bearer`` session counts only from ``Authorization: Session <token>``, a ``cookie`` session
  only from the cookie. A session counts only in its own audience.
- An ``impersonation`` session gives an actor with ``impersonator_id`` set to the real user.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping
from datetime import datetime, timedelta
from typing import Literal

import sqlalchemy as sa
from launchwright.kernel import Actor, LaunchwrightError, SystemClock
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")
SESSION_IDLE_MS = 7 * 86_400_000
IMPERSONATION_IDLE_MS = 30 * 60_000
TABLE_KEYS = frozenset(
    {
        *("users", "identities", "visitors", "devices", "sessions", "magic_links", "email_codes"),
        *("totp", "recovery_codes", "trusted_browsers", "link_tokens", "merges", "events"),
    }
)

Transport = Literal["cookie", "bearer"]


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _tables(names: Mapping[str, str] | None) -> tuple[sa.Table, sa.Table]:
    """The users and sessions tables under the names of the ``db.tables.auth`` map."""
    given = dict(names or {})
    unknown = sorted(set(given) - TABLE_KEYS)
    if unknown:
        raise LaunchwrightError(
            "auth.tables.unknown",
            f"auth has no table key {', '.join(unknown)}; "
            f"the keys are {', '.join(sorted(TABLE_KEYS))}",
            context={"unknown": unknown},
        )
    meta = sa.MetaData()
    uuid = postgresql.UUID(as_uuid=False)
    stamp = sa.DateTime(timezone=True)
    users = sa.Table(
        given.get("users", "auth_users"),
        meta,
        sa.Column("id", uuid, primary_key=True),
        sa.Column("status", sa.Text),
    )
    sessions = sa.Table(
        given.get("sessions", "auth_sessions"),
        meta,
        sa.Column("id", uuid, primary_key=True),
        sa.Column("tenant_id", uuid),
        sa.Column("user_id", uuid),
        sa.Column("token_hash", sa.Text),
        sa.Column("kind", sa.Text),
        sa.Column("impersonator_id", sa.Text, nullable=True),
        sa.Column("transport", sa.Text),
        sa.Column("last_seen_at", stamp),
        sa.Column("expires_at", stamp),
        sa.Column("revoked_at", stamp, nullable=True),
        sa.Column("audience", sa.Text),
    )
    return users, sessions


def _idle(name: str, ms: int) -> timedelta:
    if ms <= 0:
        raise LaunchwrightError(
            "auth.sessions.idle", f"{name} must be above 0 ms", context={"key": name}
        )
    return timedelta(milliseconds=ms)


async def verify_session(
    session: AsyncSession,
    token: str,
    *,
    transport: Transport = "cookie",
    audience: str = "default",
    tables: Mapping[str, str] | None = None,
    idle_ms: int = SESSION_IDLE_MS,
    impersonation_idle_ms: int = IMPERSONATION_IDLE_MS,
    now: datetime | None = None,
) -> Actor | None:
    """The actor of a live session token of ``transport`` and ``audience``, or None. It never writes.

    ``tables`` is the ``db.tables.auth`` map (table key to physical name), else ``auth_<key>``.
    ``audience`` is ``default`` or a name of ``auth.sessions.audiences`` of the TS config.
    ``idle_ms`` is the ``idleMs`` of that audience, and ``impersonation_idle_ms`` is
    ``auth.impersonation.idleMs``. ``via`` is ``session``. During an
    impersonation, ``user_id`` is the impersonated user and ``impersonator_id`` is the real user.
    """
    users, sessions = _tables(tables)
    idle = {
        "session": _idle("idle_ms", idle_ms),
        "impersonation": _idle("impersonation_idle_ms", impersonation_idle_ms),
    }
    if not TOKEN.match(token):
        return None
    at = now or SystemClock().now()
    s, u = sessions.c, users.c
    query = (
        sa.select(
            s.user_id,
            s.tenant_id,
            s.kind,
            s.impersonator_id,
            s.transport,
            s.last_seen_at,
            s.audience,
        )
        .select_from(sessions.join(users, u.id == s.user_id))
        .where(
            s.token_hash == _token_hash(token),
            s.revoked_at.is_(None),
            s.expires_at > at,
            u.status == "active",
        )
        .limit(1)
    )
    row = (await session.execute(query)).first()
    if row is None or (row.transport or "cookie") != transport:
        return None
    if (row.audience or "default") != audience:
        return None
    ttl = idle["impersonation"] if row.kind == "impersonation" else idle["session"]
    if row.last_seen_at + ttl <= at:
        return None
    return Actor(
        user_id=str(row.user_id),
        tenant_id=str(row.tenant_id),
        via="session",
        impersonator_id=row.impersonator_id,
    )

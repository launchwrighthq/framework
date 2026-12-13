"""The actor of a session token, over the tables that TS writes. The rules are those of the TS
``SessionService.verify`` and session guard, without the ``last_seen_at`` write:

- The token is 43 base64url characters. The table holds its SHA-256 hex only.
- A session counts when it is not ended, before ``expires_at``, within its own ``idle_ms`` (else
  the idle TTL of its kind) of ``last_seen_at``, and its user has ``status = 'active'``.
- A ``bearer`` session counts only from ``Authorization: Session <token>``, a ``cookie`` session
  only from the cookie. A session counts only in its own audience.
- The idle TTL and ``totpRequired`` come from the audience in ``auth.sessions`` of ``config``. A
  user session of a ``totpRequired`` audience with no confirmed TOTP raises auth.totp.required.
- ``impersonator_id`` is the real user of an ``impersonation`` and the operator of a ``login-as``.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

import sqlalchemy as sa
from launchwright.kernel import Actor, LaunchwrightError, SystemClock
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")
SESSION_IDLE_MS = 7 * 86_400_000
IMPERSONATION_IDLE_MS = 30 * 60_000
OPERATOR_KINDS = ("impersonation", "login-as")
TABLE_KEYS = frozenset(
    {
        *("users", "identities", "visitors", "devices", "sessions", "magic_links", "email_codes"),
        *("totp", "recovery_codes", "trusted_browsers", "link_tokens", "merges", "events"),
    }
)

Transport = Literal["cookie", "bearer"]
DEFAULT_AUDIENCE = "default"


@dataclass(frozen=True)
class _Audience:
    """The settings of one audience that ``verify_session`` applies."""

    idle_ms: int
    impersonation_idle_ms: int
    totp_required: bool


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _tables(names: Mapping[str, str] | None) -> tuple[sa.Table, sa.Table, sa.Table]:
    """The users, sessions and totp tables under the names of the ``db.tables.auth`` map."""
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
        sa.Column("idle_ms", sa.Integer, nullable=True),
    )
    totp = sa.Table(
        given.get("totp", "auth_totp"),
        meta,
        sa.Column("user_id", uuid, primary_key=True),
        sa.Column("confirmed_at", stamp, nullable=True),
    )
    return users, sessions, totp


def _idle(name: str, ms: object) -> timedelta:
    if not isinstance(ms, int) or isinstance(ms, bool) or ms <= 0:
        raise LaunchwrightError(
            "auth.sessions.idle", f"{name} must be above 0 ms", context={"key": name}
        )
    return timedelta(milliseconds=ms)


def _audience(
    config: Mapping[str, Any] | None,
    audience: str,
    idle_ms: int | None,
    impersonation_idle_ms: int | None,
) -> _Audience:
    """The settings of ``audience`` from the ``auth`` config section. An argument wins."""
    if config is None:
        if audience != DEFAULT_AUDIENCE:
            raise LaunchwrightError(
                "auth.sessions.config",
                f'verify_session needs config= (the auth config section) for audience "{audience}"',
                context={"audience": audience},
            )
        config = {}
    sessions: Mapping[str, Any] = config.get("sessions") or {}
    named: Mapping[str, Any] = {}
    if audience != DEFAULT_AUDIENCE:
        audiences: Mapping[str, Any] = sessions.get("audiences") or {}
        if audience not in audiences:
            known = ", ".join([DEFAULT_AUDIENCE, *sorted(audiences)])
            raise LaunchwrightError(
                "auth.audience.unknown",
                f'auth.sessions has no audience "{audience}". The audiences are {known}',
                context={"audience": audience},
            )
        named = audiences[audience]
    impersonation: Mapping[str, Any] = config.get("impersonation") or {}
    return _Audience(
        idle_ms=_first(idle_ms, named.get("idleMs"), sessions.get("idleMs"), SESSION_IDLE_MS),
        impersonation_idle_ms=_first(
            impersonation_idle_ms, impersonation.get("idleMs"), IMPERSONATION_IDLE_MS
        ),
        totp_required=named.get("totpRequired") is True,
    )


def _first(*values: Any) -> Any:
    """The first value that is not None."""
    return next(v for v in values if v is not None)


async def verify_session(
    session: AsyncSession,
    token: str,
    *,
    transport: Transport = "cookie",
    audience: str = DEFAULT_AUDIENCE,
    config: Mapping[str, Any] | None = None,
    tables: Mapping[str, str] | None = None,
    idle_ms: int | None = None,
    impersonation_idle_ms: int | None = None,
    now: datetime | None = None,
) -> Actor | None:
    """The actor of a live session token of ``transport`` and ``audience``, or None. No write.

    ``config`` is the ``auth`` config section that TS reads. It gives the ``idleMs`` and
    ``totpRequired`` of ``audience`` and ``auth.impersonation.idleMs``. An audience other than
    ``default`` needs it. ``idle_ms`` and ``impersonation_idle_ms`` override the config.
    ``tables`` is the ``db.tables.auth`` map (table key to physical name), else ``auth_<key>``.
    ``via`` is ``session``. During an impersonation, ``user_id`` is the impersonated user and
    ``impersonator_id`` is the real user.
    """
    users, sessions, totp = _tables(tables)
    settings = _audience(config, audience, idle_ms, impersonation_idle_ms)
    idle = {
        "session": _idle("idle_ms", settings.idle_ms),
        "impersonation": _idle("impersonation_idle_ms", settings.impersonation_idle_ms),
    }
    if not TOKEN.match(token):
        return None
    at = now or SystemClock().now()
    s, u = sessions.c, users.c
    columns: list[Any] = [
        *(s.user_id, s.tenant_id, s.kind, s.impersonator_id, s.transport, s.last_seen_at),
        s.audience,
        s.idle_ms,
    ]
    if settings.totp_required:
        confirmed = sa.exists().where(totp.c.user_id == s.user_id, totp.c.confirmed_at.is_not(None))
        columns.append(confirmed.label("factor"))
    query = (
        sa.select(*columns)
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
    if (row.audience or DEFAULT_AUDIENCE) != audience:
        return None
    ttl = idle["impersonation"] if row.kind == "impersonation" else idle["session"]
    if row.idle_ms is not None:
        ttl = timedelta(milliseconds=row.idle_ms)
    if row.last_seen_at + ttl <= at:
        return None
    if settings.totp_required and row.kind not in OPERATOR_KINDS and not row.factor:
        raise LaunchwrightError(
            "auth.totp.required",
            "This needs the second factor. Turn it on first",
            context={"audience": audience},
        )
    return Actor(
        user_id=str(row.user_id),
        tenant_id=str(row.tenant_id),
        via="session",
        impersonator_id=row.impersonator_id,
    )

"""The Python write side of the audit log, into the same table as the TS side.

``build_record`` gives the statements of one row. ``record_sync`` and ``record`` run them in the
transaction of the caller. They never commit and never roll back.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from launchwright.audit.services.diff import stored_diff, to_json
from launchwright.kernel import VIAS, Actor, Clock, LaunchwrightError, SystemClock, Via
from launchwright.kernel import uuid7 as uuid7
from launchwright.secrets import redact
from sqlalchemy.dialects import postgresql
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.sql import Executable


def audit_table(name: str = "audit_log", metadata: sa.MetaData | None = None) -> sa.Table:
    """The audit table with the columns that the TS schema (``ts/src/schema.mts``) defines."""
    return sa.Table(
        name,
        metadata if metadata is not None else sa.MetaData(),
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column(
            "at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column("actor_id", sa.Text, nullable=False),
        sa.Column("impersonator_id", sa.Text, nullable=True),
        sa.Column("via", sa.Text, nullable=True),
        sa.Column("action", sa.Text, nullable=False),
        sa.Column("entity", sa.Text, nullable=True),
        sa.Column("entity_id", sa.Text, nullable=True),
        sa.Column("before", postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column("after", postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column("meta", postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column("reason", sa.Text, nullable=True),
        sa.Column("ip", sa.Text, nullable=True),
    )


AUDIT_LOG = audit_table()
"""The audit table under its default name ``audit_log``."""


@dataclass(frozen=True)
class AuditEntry:
    """What one audit row says. The actor and the time come from the runner.

    ``entity`` and ``entity_id`` are None for a row with no entity, such as a system event.
    ``tenant_id`` is keyword-only.
    """

    action: str
    entity: str | None = None
    entity_id: str | None = None
    tenant_id: str = field(kw_only=True)
    before: Any = None
    after: Any = None
    via: Via | None = None
    meta: Mapping[str, Any] | None = None
    reason: str | None = None
    ip: str | None = None


def _require(value: object, name: str) -> None:
    if not isinstance(value, str) or not value:
        raise LaunchwrightError(
            "audit.record.invalid",
            f'An audit row needs a non-empty "{name}".',
            context={"field": name},
        )


def _require_if_set(value: object, name: str) -> None:
    if value is not None:
        _require(value, name)


def audit_row(
    *,
    actor: Actor,
    action: str,
    entity: str | None = None,
    entity_id: str | None = None,
    before: Any,
    after: Any,
    tenant_id: str,
    via: Via | None = None,
    meta: Mapping[str, Any] | None = None,
    redact_keys: Iterable[str] = (),
    reason: str | None = None,
    ip: str | None = None,
    row_id: str | None = None,
    allow: Iterable[str] = (),
) -> dict[str, Any]:
    """The column values of one audit row: checked, diffed and redacted.

    ``row_id`` gives the id. Without it, the id is a new ``uuid7()``. ``allow`` lists the keys
    that the word rule of ``redact`` does not redact.
    """
    _require(actor.user_id, "actor.user_id")
    _require(action, "action")
    _require_if_set(entity, "entity")
    _require_if_set(entity_id, "entity_id")
    try:
        uuid.UUID(tenant_id)
    except (ValueError, TypeError, AttributeError) as error:
        raise LaunchwrightError(
            "audit.record.invalid",
            f'Tenant id "{tenant_id}" is not a UUID.',
            context={"field": "tenant_id"},
        ) from error
    channel = via if via is not None else actor.via
    if channel is not None and channel not in VIAS:
        raise LaunchwrightError(
            "audit.record.invalid",
            f'Audit "via" must be one of {", ".join(VIAS)}.',
            context={"field": "via", "via": channel},
        )
    keys = list(redact_keys)
    allowed = list(allow)
    stored_before, stored_after = stored_diff(before, after, keys, allow=allowed)
    return {
        "id": row_id if row_id is not None else uuid7(),
        "tenant_id": tenant_id,
        "actor_id": actor.user_id,
        "impersonator_id": actor.impersonator_id,
        "via": channel,
        "action": action,
        "entity": entity,
        "entity_id": entity_id,
        "before": stored_before,
        "after": stored_after,
        "meta": None if meta is None else redact(to_json(dict(meta)), keys, allow=allowed),
        "reason": reason,
        "ip": ip,
    }


def build_record(
    entry: AuditEntry,
    *,
    actor: Actor,
    at: datetime,
    table: sa.Table = AUDIT_LOG,
    redact_keys: Iterable[str] = (),
    row_id: str | None = None,
    allow: Iterable[str] = (),
) -> list[Executable]:
    """The statements that write one audit row at time ``at``. No I/O.

    ``before`` and ``after`` keep only the changed keys, then pass through ``redact``.
    ``row_id`` gives the id. Without it, the id is ``uuid7(at)``.
    """
    row = audit_row(
        actor=actor,
        action=entry.action,
        entity=entry.entity,
        entity_id=entry.entity_id,
        before=entry.before,
        after=entry.after,
        tenant_id=entry.tenant_id,
        via=entry.via,
        meta=entry.meta,
        redact_keys=redact_keys,
        reason=entry.reason,
        ip=entry.ip,
        row_id=row_id if row_id is not None else uuid7(at),
        allow=allow,
    )
    return [sa.insert(table).values(**row, at=at)]


def _plan(
    entry: AuditEntry,
    actor: Actor,
    table: sa.Table,
    redact_keys: Iterable[str],
    clock: Clock | None,
    allow: Iterable[str],
) -> tuple[str, list[Executable]]:
    at = (clock or SystemClock()).now()
    row_id = uuid7(at)
    statements = build_record(
        entry,
        actor=actor,
        at=at,
        table=table,
        redact_keys=redact_keys,
        row_id=row_id,
        allow=allow,
    )
    return row_id, statements


def record_sync(
    session: Session | Connection,
    entry: AuditEntry,
    *,
    actor: Actor,
    table: sa.Table = AUDIT_LOG,
    redact_keys: Iterable[str] = (),
    clock: Clock | None = None,
    allow: Iterable[str] = (),
) -> str:
    """Insert one audit row in the transaction of ``session`` and return its id.

    The caller commits, so the row commits or rolls back with the write it describes.
    """
    row_id, statements = _plan(entry, actor, table, redact_keys, clock, allow)
    for statement in statements:
        session.execute(statement)
    return row_id


async def record(
    session: AsyncSession | AsyncConnection,
    entry: AuditEntry,
    *,
    actor: Actor,
    table: sa.Table = AUDIT_LOG,
    redact_keys: Iterable[str] = (),
    clock: Clock | None = None,
    allow: Iterable[str] = (),
) -> str:
    """The async form of ``record_sync``: the same row in the transaction of ``session``."""
    row_id, statements = _plan(entry, actor, table, redact_keys, clock, allow)
    for statement in statements:
        await session.execute(statement)
    return row_id

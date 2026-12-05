"""The distinct values of one filter field, for the filter lists of a console page.

``build_distinct`` runs the SQL of ``AuditService.distinct`` of TS (``audit-log.mts``).
"""

from __future__ import annotations

from typing import Any, Literal, get_args

import sqlalchemy as sa
from launchwright.audit.services.query import check_limit, like_pattern, tenant_filter
from launchwright.audit.services.record import AUDIT_LOG
from launchwright.kernel import LaunchwrightError
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session

DistinctField = Literal["actor", "action", "entity", "tenant_id"]
DISTINCT_FIELDS: tuple[str, ...] = get_args(DistinctField)
_COLUMNS = {"actor": "actor_id", "action": "action", "entity": "entity", "tenant_id": "tenant_id"}


def build_distinct(
    field: DistinctField,
    *,
    tenant_id: str | None,
    q: str | None = None,
    limit: int | None = None,
    table: sa.Table = AUDIT_LOG,
    max_limit: int = 200,
) -> sa.Select[Any]:
    """The select of each value of ``field`` once, in ascending order, without null.

    ``tenant_id`` None reads the rows of every tenant, for an operator page. ``q`` keeps a value
    that holds the text, in any case. ``limit`` is 1 to ``max_limit``, default ``max_limit``.
    Raises ``audit.distinct.field``, ``audit.query.limit`` or ``db.tenant.invalid``.
    """
    if field not in DISTINCT_FIELDS:
        raise LaunchwrightError(
            "audit.distinct.field",
            f"The audit distinct field must be one of {', '.join(DISTINCT_FIELDS)}.",
            context={"field": field},
        )
    count = check_limit(max_limit if limit is None else limit, max_limit, "distinct")
    column = table.c[_COLUMNS[field]]
    value = sa.cast(column, sa.Text)
    conditions: list[sa.ColumnElement[bool]] = [column.is_not(None)]
    if tenant_id is not None:
        conditions.append(tenant_filter(table, tenant_id))
    if q:
        conditions.append(value.ilike(like_pattern(q)))
    return (
        sa.select(value.label("value")).distinct().where(*conditions).order_by(value).limit(count)
    )


def distinct_sync(
    session: Session | Connection,
    field: DistinctField,
    *,
    tenant_id: str | None,
    q: str | None = None,
    limit: int | None = None,
    table: sa.Table = AUDIT_LOG,
    max_limit: int = 200,
) -> list[str]:
    """The values of ``build_distinct``, on a sync ``Session`` or ``Connection``."""
    statement = build_distinct(
        field, tenant_id=tenant_id, q=q, limit=limit, table=table, max_limit=max_limit
    )
    return list(session.execute(statement).scalars().all())


async def distinct(
    session: AsyncSession | AsyncConnection,
    field: DistinctField,
    *,
    tenant_id: str | None,
    q: str | None = None,
    limit: int | None = None,
    table: sa.Table = AUDIT_LOG,
    max_limit: int = 200,
) -> list[str]:
    """The async form of ``distinct_sync``."""
    statement = build_distinct(
        field, tenant_id=tenant_id, q=q, limit=limit, table=table, max_limit=max_limit
    )
    return list((await session.execute(statement)).scalars().all())

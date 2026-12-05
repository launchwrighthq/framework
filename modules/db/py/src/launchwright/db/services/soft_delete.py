"""Soft delete and the personal marker for the tables of ``tables.py``.

The generated tables carry the markers of the TS schema: ``Table.info["soft_delete"]`` and
``Column.info["personal"]``. These helpers read them, as the TS helpers of the ``db`` module do.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import sqlalchemy as sa
from launchwright.db.services.runtime import utc_now
from launchwright.db.services.tables import PERSONAL, SOFT_DELETE
from launchwright.kernel import LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncSession

DELETED_AT = "deleted_at"
PURGE_CHUNK = 1000
"""The rows that one purge statement deletes at most: the default of ``db.deleteChunk``."""

Condition = sa.ColumnElement[bool]


def is_soft_delete(table: sa.Table) -> bool:
    """True for a table that ``tables.py`` marks as a soft-delete table."""
    return bool(table.info.get(SOFT_DELETE))


def deleted_at(table: sa.Table) -> sa.Column[Any]:
    """The ``deleted_at`` column. Any other table raises ``db.softDelete.table``."""
    if not is_soft_delete(table):
        raise LaunchwrightError(
            "db.softDelete.table",
            f"Table {table.name} is not a soft-delete table. Give it softDelete: true in TS.",
            context={"table": table.name},
        )
    return table.c[DELETED_AT]


def not_deleted(table: sa.Table) -> Condition:
    """The filter ``deleted_at IS NULL``: the rows that are not deleted."""
    return deleted_at(table).is_(None)


def with_deleted(table: sa.Table) -> sa.Table:
    """The table itself, for a query that reads deleted rows too. It marks the intent."""
    deleted_at(table)
    return table


async def soft_delete(
    session: AsyncSession, table: sa.Table, *conditions: Condition, at: datetime | None = None
) -> int:
    """Set ``deleted_at`` on the rows that match and are not deleted. Gives the count."""
    column = deleted_at(table)
    query = (
        sa.update(table)
        .where(column.is_(None), *conditions)
        .values({DELETED_AT: at or utc_now()})
        .returning(sa.literal(1))
    )
    return len((await session.execute(query)).all())


async def restore(session: AsyncSession, table: sa.Table, *conditions: Condition) -> int:
    """Clear ``deleted_at`` on the deleted rows that match. Gives the count."""
    column = deleted_at(table)
    query = (
        sa.update(table)
        .where(column.is_not(None), *conditions)
        .values({DELETED_AT: None})
        .returning(sa.literal(1))
    )
    return len((await session.execute(query)).all())


async def purge_soft_deleted(
    session: AsyncSession, table: sa.Table, before: datetime, chunk: int = PURGE_CHUNK
) -> int:
    """Hard-delete the rows deleted before ``before``, ``chunk`` rows per statement."""
    column = deleted_at(table)
    total = 0
    while True:
        ctid: sa.ColumnClause[Any] = sa.literal_column("ctid")
        batch = sa.select(ctid).select_from(table).where(column < before).limit(chunk)
        query = sa.delete(table).where(ctid.in_(batch.scalar_subquery())).returning(sa.literal(1))
        count = len((await session.execute(query)).all())
        total += count
        if count < chunk:
            return total


def personal_columns(table: sa.Table) -> dict[str, str]:
    """The wipe of each personal column, by column name: ``null``, ``hash`` or ``json-null``."""
    return {c.name: str(c.info[PERSONAL]) for c in table.columns if c.info.get(PERSONAL)}


def _wipe_value(column: sa.Column[Any], wipe: str) -> sa.ColumnElement[Any]:
    """The value of a wiped column. A hash takes a random salt per row, so it links to nothing."""
    if wipe == "null":
        return sa.null()
    if wipe == "json-null":
        return sa.cast(sa.literal("null", sa.Text), column.type)
    old = sa.func.coalesce(sa.cast(column, sa.Text), "")
    salted = sa.func.convert_to(old + sa.cast(sa.func.gen_random_uuid(), sa.Text), "UTF8")
    return sa.literal("erased:", sa.Text) + sa.func.encode(sa.func.sha256(salted), "hex")


async def erase_rows(
    session: AsyncSession, table: sa.Table, *conditions: Condition, at: datetime | None = None
) -> int:
    """Wipe the personal columns of the rows that match, and soft-delete them on a soft-delete
    table (a deleted row keeps its time). Gives the count."""
    if not conditions:
        raise LaunchwrightError(
            "db.erase.filter",
            f"erase_rows on {table.name} needs a filter: without one it wipes every row.",
            context={"table": table.name},
        )
    values: dict[str, Any] = {
        name: _wipe_value(table.c[name], wipe) for name, wipe in personal_columns(table).items()
    }
    if is_soft_delete(table):
        values[DELETED_AT] = sa.func.coalesce(table.c[DELETED_AT], at or utc_now())
    if not values:
        return 0
    query = sa.update(table).where(*conditions).values(values).returning(sa.literal(1))
    return len((await session.execute(query)).all())

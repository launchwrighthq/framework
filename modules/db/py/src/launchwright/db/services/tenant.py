"""Tenant isolation for SQLAlchemy tables, the Python form of ``scopedQuery``.

``scoped(session, table, tenant_id)`` refuses a table with a ``tenant_id`` column when it gets no
tenant, so no query can read or change the rows of every tenant. For a table without
``tenant_id``, the tenant is not used.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any

import sqlalchemy as sa
from launchwright.db.services.soft_delete import is_soft_delete, not_deleted
from launchwright.kernel import LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncSession

TENANT_COLUMN = "tenant_id"

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)

Condition = sa.ColumnElement[bool]


def tenant_column(table: sa.Table) -> sa.Column[Any] | None:
    """The ``tenant_id`` column of a table, or None."""
    for column in table.columns:
        if column.name == TENANT_COLUMN:
            return column
    return None


def missing_tenant(table: str | None = None) -> LaunchwrightError:
    """The error for a query on a tenant-scoped table with no tenant."""
    where = f" for table {table}" if table else ""
    return LaunchwrightError(
        "db.tenant.missing",
        f"No tenant{where}. Pass the tenant id of the request or job. "
        "A query without it would read every tenant.",
        context={"table": table} if table else {},
    )


class ScopedQuery:
    """Queries on one table, filtered to one tenant when the table has ``tenant_id``.

    On a soft-delete table, the filter also hides the deleted rows; ``with_deleted()`` gives the
    queries without it.
    """

    def __init__(
        self,
        session: AsyncSession,
        table: sa.Table,
        tenant_id: str | None,
        hide_deleted: bool | None = None,
    ) -> None:
        self.session = session
        self.table = table
        self.tenant_id = tenant_id
        self._column = tenant_column(table) if tenant_id is not None else None
        self._hide_deleted = is_soft_delete(table) if hide_deleted is None else hide_deleted

    def with_deleted(self) -> ScopedQuery:
        """The same queries, with the deleted rows of a soft-delete table."""
        return ScopedQuery(self.session, self.table, self.tenant_id, hide_deleted=False)

    def where(self, *conditions: Condition) -> Condition:
        """The tenant and soft delete filters AND each condition. ``true`` when there is none."""
        parts: list[Condition] = []
        if self._column is not None:
            parts.append(self._column == self.tenant_id)
        if self._hide_deleted:
            parts.append(not_deleted(self.table))
        parts.extend(conditions)
        return sa.and_(sa.true(), *parts)

    def stamp(self, row: Mapping[str, Any]) -> dict[str, Any]:
        """The row with ``tenant_id`` set. Raises ``db.tenant.mismatch`` for another tenant."""
        out = dict(row)
        if self._column is None:
            return out
        given = out.get(TENANT_COLUMN)
        if given is not None and str(given) != self.tenant_id:
            raise LaunchwrightError(
                "db.tenant.mismatch",
                f"The row has tenant {given}, but the scope is tenant {self.tenant_id}.",
                context={"tenant_id": self.tenant_id, "row_tenant_id": str(given)},
            )
        out[TENANT_COLUMN] = self.tenant_id
        return out

    async def select(self, *conditions: Condition) -> list[sa.RowMapping]:
        """The rows of the tenant that match every condition."""
        result = await self.session.execute(sa.select(self.table).where(self.where(*conditions)))
        return list(result.mappings().all())

    async def first(self, *conditions: Condition) -> sa.RowMapping | None:
        """The first row of the tenant that matches, or None."""
        query = sa.select(self.table).where(self.where(*conditions)).limit(1)
        return (await self.session.execute(query)).mappings().first()

    async def count(self, *conditions: Condition) -> int:
        """The number of rows of the tenant that match."""
        query = sa.select(sa.func.count()).select_from(self.table).where(self.where(*conditions))
        return int((await self.session.execute(query)).scalar_one())

    async def insert(
        self, rows: Mapping[str, Any] | Sequence[Mapping[str, Any]]
    ) -> list[sa.RowMapping]:
        """Inserts rows with ``tenant_id`` set from the scope. Gives the inserted rows."""
        values = [self.stamp(rows)] if isinstance(rows, Mapping) else [self.stamp(r) for r in rows]
        if not values:
            return []
        result = await self.session.execute(
            sa.insert(self.table).values(values).returning(self.table)
        )
        return list(result.mappings().all())

    async def update(
        self, values: Mapping[str, Any], *conditions: Condition
    ) -> list[sa.RowMapping]:
        """Updates the rows of the tenant. A change of tenant raises ``db.tenant.mismatch``."""
        if self._column is not None:
            self.stamp(values)
        change = dict(values)
        query = (
            sa.update(self.table)
            .where(self.where(*conditions))
            .values(change)
            .returning(self.table)
        )
        return list((await self.session.execute(query)).mappings().all())

    async def delete(self, *conditions: Condition) -> list[sa.RowMapping]:
        """Deletes the rows of the tenant that match. Gives the deleted rows."""
        query = sa.delete(self.table).where(self.where(*conditions)).returning(self.table)
        return list((await self.session.execute(query)).mappings().all())


def scoped(session: AsyncSession, table: sa.Table, tenant_id: str | None) -> ScopedQuery:
    """The repository helper for one table, the Python form of ``scopedQuery``.

    For a table with ``tenant_id``, a None tenant raises ``db.tenant.missing`` here, and a tenant
    id that is not a UUID raises ``db.tenant.invalid``. Every query then filters on the tenant,
    and ``insert`` sets it. For a table without ``tenant_id``, the tenant is not used.
    """
    if tenant_column(table) is None:
        return ScopedQuery(session, table, None)
    if tenant_id is None:
        raise missing_tenant(table.name)
    if not _UUID.match(tenant_id):
        raise LaunchwrightError(
            "db.tenant.invalid",
            f'Tenant id "{tenant_id}" is not a UUID.',
            context={"tenant_id": tenant_id},
        )
    return ScopedQuery(session, table, tenant_id)

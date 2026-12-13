"""``AuditLog``: the writer and the reader of section ``audit`` on the app engine."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from launchwright.audit.services import distinct as values
from launchwright.audit.services import query as reader
from launchwright.audit.services.record import AuditEntry, audit_table, record, record_sync
from launchwright.db import session as db_session
from launchwright.kernel import Actor, Clock, Via
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession
from sqlalchemy.orm import Session


class AuditLog:
    """The audit log that ``AuditProvider`` gives. It has no update or delete method.

    A method with ``conn`` or ``session`` runs in that transaction. ``record``, ``query`` and
    ``export_csv`` without ``conn`` open one transaction on the engine.
    """

    def __init__(
        self,
        engine: AsyncEngine,
        table: str = "audit_log",
        redact_keys: Iterable[str] = (),
        clock: Clock | None = None,
        *,
        allow: Iterable[str] = (),
        max_limit: int = 200,
        export_max: int = 10_000,
    ):
        self.engine = engine
        self.table = audit_table(table)
        self.redact_keys = tuple(redact_keys)
        self.allow = tuple(allow)
        self.clock = clock
        self.max_limit = max_limit
        self.export_max = export_max

    def _write(self) -> dict[str, Any]:
        return {
            "table": self.table,
            "redact_keys": self.redact_keys,
            "allow": self.allow,
            "clock": self.clock,
        }

    def _export(self) -> dict[str, Any]:
        return {**self._write(), "export_max": self.export_max}

    async def record(
        self,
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
        conn: AsyncSession | AsyncConnection | None = None,
        reason: str | None = None,
        ip: str | None = None,
    ) -> str:
        """Insert one row. With ``conn``, in that transaction. Without it, in a new one.

        Without ``entity`` and ``entity_id``, the row stores null in both columns.
        """
        entry = AuditEntry(
            action=action,
            entity=entity,
            entity_id=entity_id,
            tenant_id=tenant_id,
            before=before,
            after=after,
            via=via,
            meta=meta,
            reason=reason,
            ip=ip,
        )
        if conn is not None:
            return await record(conn, entry, actor=actor, **self._write())
        async with db_session(self.engine) as s:
            return await record(s, entry, actor=actor, **self._write())

    def record_sync(self, session: Session | Connection, entry: AuditEntry, *, actor: Actor) -> str:
        """``record_sync`` with the table and the redaction keys of section ``audit``."""
        return record_sync(session, entry, actor=actor, **self._write())

    async def query(
        self, f: reader.AuditQuery, *, conn: AsyncSession | AsyncConnection | None = None
    ) -> reader.AuditPage:
        """One page of the rows that match ``f``. ``f.limit`` is 1 to ``audit.maxLimit``."""
        if conn is not None:
            return await reader.query(conn, f, table=self.table, max_limit=self.max_limit)
        async with db_session(self.engine) as s:
            return await reader.query(s, f, table=self.table, max_limit=self.max_limit)

    def query_sync(self, session: Session | Connection, f: reader.AuditQuery) -> reader.AuditPage:
        """``query`` on a sync ``Session`` or ``Connection``."""
        return reader.query_sync(session, f, table=self.table, max_limit=self.max_limit)

    async def count(
        self, f: reader.AuditQuery, *, conn: AsyncSession | AsyncConnection | None = None
    ) -> int:
        """The count of the rows that match the filters of ``f``, for a total and a page count."""
        if conn is not None:
            return await reader.count(conn, f, table=self.table)
        async with db_session(self.engine) as s:
            return await reader.count(s, f, table=self.table)

    def count_sync(self, session: Session | Connection, f: reader.AuditQuery) -> int:
        """``count`` on a sync ``Session`` or ``Connection``."""
        return reader.count_sync(session, f, table=self.table)

    async def distinct(
        self,
        field: values.DistinctField,
        *,
        tenant_id: str | None,
        q: str | None = None,
        limit: int | None = None,
        conn: AsyncSession | AsyncConnection | None = None,
    ) -> list[str]:
        """Each value of ``field`` once, for a filter list. ``tenant_id`` None reads every tenant.

        ``limit`` is 1 to ``audit.maxLimit``, default ``audit.maxLimit``.
        """
        if conn is not None:
            return await values.distinct(
                conn,
                field,
                tenant_id=tenant_id,
                q=q,
                limit=limit,
                table=self.table,
                max_limit=self.max_limit,
            )
        async with db_session(self.engine) as s:
            return await values.distinct(
                s,
                field,
                tenant_id=tenant_id,
                q=q,
                limit=limit,
                table=self.table,
                max_limit=self.max_limit,
            )

    def distinct_sync(
        self,
        session: Session | Connection,
        field: values.DistinctField,
        *,
        tenant_id: str | None,
        q: str | None = None,
        limit: int | None = None,
    ) -> list[str]:
        """``distinct`` on a sync ``Session`` or ``Connection``."""
        return values.distinct_sync(
            session,
            field,
            tenant_id=tenant_id,
            q=q,
            limit=limit,
            table=self.table,
            max_limit=self.max_limit,
        )

    async def export_csv(
        self,
        f: reader.AuditQuery,
        *,
        actor: Actor | None = None,
        ip: str | None = None,
        conn: AsyncSession | AsyncConnection | None = None,
    ) -> str:
        """The rows that match ``f`` as CSV. With ``actor``, an ``audit.export`` row too."""
        if conn is not None:
            return await reader.export_csv(conn, f, actor=actor, ip=ip, **self._export())
        async with db_session(self.engine) as s:
            return await reader.export_csv(s, f, actor=actor, ip=ip, **self._export())

    def export_csv_sync(
        self,
        session: Session | Connection,
        f: reader.AuditQuery,
        *,
        actor: Actor | None = None,
        ip: str | None = None,
    ) -> str:
        """``export_csv`` on a sync ``Session`` or ``Connection``. The caller commits."""
        return reader.export_csv_sync(session, f, actor=actor, ip=ip, **self._export())

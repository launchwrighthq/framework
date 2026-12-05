"""The fleet store in Postgres, over the tables of ``tables.py`` (SQLAlchemy core, async)."""

from __future__ import annotations

from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import asdict, fields
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from launchwright.kernel import EventBus, LaunchwrightError
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from ..tables import GpuTables
from .events import host_added, host_changed
from .store import LIVE_STATES, HostRecord, LedgerKind, LedgerRow, StrikeRecord, unknown_host

_HOST_FIELDS = {f.name for f in fields(HostRecord)}


def _host(row: Mapping[Any, Any]) -> HostRecord:
    data = {k: v for k, v in row.items() if k in _HOST_FIELDS}
    data["services"] = tuple(data.get("services") or ())
    return HostRecord(**data)


def _ledger(row: Mapping[Any, Any]) -> LedgerRow:
    return LedgerRow(**dict(row))


class SqlFleetStore:
    """Host, ledger and strike rows in Postgres. Each call is one transaction. A host writer
    with ``conn`` runs in a savepoint of the caller's transaction instead. ``events`` gets the
    events of ``services/events.py`` after each host change."""

    def __init__(
        self, engine: AsyncEngine, tables: GpuTables, *, events: EventBus | None = None
    ) -> None:
        self.engine = engine
        self.tables = tables
        self.events = events

    @asynccontextmanager
    async def _begin(self, conn: AsyncConnection | None) -> AsyncIterator[AsyncConnection]:
        if conn is None:
            async with self.engine.begin() as own:
                yield own
            return
        async with conn.begin_nested():
            yield conn

    async def add_host(self, host: HostRecord, *, conn: AsyncConnection | None = None) -> None:
        values = asdict(host)
        values["services"] = list(host.services)
        try:
            async with self._begin(conn) as c:
                await c.execute(sa.insert(self.tables.hosts).values(**values))
        except IntegrityError as error:
            raise LaunchwrightError(
                "gpu.host.exists", f"host {host.id} exists", context={"host": host.id}
            ) from error
        await host_added(self.events, host, conn=conn)

    async def get_host(self, host_id: str) -> HostRecord | None:
        t = self.tables.hosts
        async with self.engine.connect() as conn:
            row = (await conn.execute(sa.select(t).where(t.c.id == host_id))).mappings().first()
        return None if row is None else _host(row)

    async def update_host(
        self, host_id: str, *, conn: AsyncConnection | None = None, **changes: Any
    ) -> HostRecord:
        """Change fields of a host. A change of ``state`` locks the row first, so the event
        names the state that the change left."""
        t = self.tables.hosts
        if "services" in changes:
            changes["services"] = list(changes["services"])
        async with self._begin(conn) as c:
            previous = None
            if "state" in changes:
                locked = sa.select(t.c.state).where(t.c.id == host_id).with_for_update()
                previous = (await c.execute(locked)).scalar()
            update = sa.update(t).where(t.c.id == host_id).values(**changes).returning(t)
            row = (await c.execute(update)).mappings().first()
        if row is None:
            raise unknown_host(host_id)
        host = _host(row)
        if previous is not None:
            await host_changed(self.events, previous, host, conn=conn)
        return host

    async def update_host_if(
        self,
        host_id: str,
        expect_state: str,
        *,
        conn: AsyncConnection | None = None,
        **changes: Any,
    ) -> HostRecord | None:
        t = self.tables.hosts
        if "services" in changes:
            changes["services"] = list(changes["services"])
        async with self._begin(conn) as c:
            row = (
                (
                    await c.execute(
                        sa.update(t)
                        .where(t.c.id == host_id, t.c.state == expect_state)
                        .values(**changes)
                        .returning(t)
                    )
                )
                .mappings()
                .first()
            )
        if row is None:
            return None
        host = _host(row)
        await host_changed(self.events, expect_state, host, conn=conn)
        return host

    async def hosts(
        self, *, live: bool = True, pool: str | None = None, since: datetime | None = None
    ) -> list[HostRecord]:
        t = self.tables.hosts
        query = sa.select(t).order_by(t.c.created_at, t.c.id)
        if live:
            query = query.where(t.c.state.in_(LIVE_STATES))
        if pool is not None:
            query = query.where(t.c.pool == pool)
        if since is not None:
            query = query.where(t.c.created_at >= since)
        async with self.engine.connect() as conn:
            rows = (await conn.execute(query)).mappings().all()
        return [_host(r) for r in rows]

    async def add_ledger(self, row: LedgerRow) -> None:
        async with self.engine.begin() as conn:
            await conn.execute(sa.insert(self.tables.ledger).values(**asdict(row)))

    async def ledger(
        self, since: datetime, until: datetime, kind: LedgerKind | None = None
    ) -> list[LedgerRow]:
        t = self.tables.ledger
        query = sa.select(t).where(t.c.at >= since, t.c.at < until).order_by(t.c.at, t.c.id)
        if kind is not None:
            query = query.where(t.c.kind == kind)
        async with self.engine.connect() as conn:
            rows = (await conn.execute(query)).mappings().all()
        return [_ledger(r) for r in rows]

    async def add_strike(self, strike: StrikeRecord) -> None:
        t = self.tables.strikes
        insert = pg_insert(t).values(**asdict(strike))
        async with self.engine.begin() as conn:
            await conn.execute(insert.on_conflict_do_nothing(index_elements=[t.c.id]))

    async def strikes(self, since: datetime) -> list[StrikeRecord]:
        t = self.tables.strikes
        open_rows = sa.select(t).where(t.c.at >= since, t.c.cleared_at.is_(None))
        query = open_rows.order_by(t.c.at, t.c.id)
        async with self.engine.connect() as conn:
            rows = (await conn.execute(query)).mappings().all()
        return [StrikeRecord(**dict(r)) for r in rows]

    async def clear_strikes(self, provider: str, machine: str, at: datetime) -> int:
        t = self.tables.strikes
        update = (
            sa.update(t)
            .where(t.c.provider == provider, t.c.machine == machine, t.c.cleared_at.is_(None))
            .values(cleared_at=at)
            .returning(t.c.id)
        )
        async with self.engine.begin() as conn:
            return len((await conn.execute(update)).all())

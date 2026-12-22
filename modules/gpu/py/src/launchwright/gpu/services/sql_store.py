"""The fleet store in Postgres, over the tables of ``tables.py`` (SQLAlchemy core, async)."""

from __future__ import annotations

from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import asdict, fields, replace
from datetime import datetime
from typing import TYPE_CHECKING, Any

import sqlalchemy as sa
from launchwright.kernel import EventBus, LaunchwrightError
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from ..tables import GpuTables
from .events import host_added, host_changed
from .store import (
    LIVE_STATES,
    FleetStateRow,
    HostCheck,
    HostRecord,
    LedgerKind,
    LedgerRow,
    LimitEventKind,
    RowClaim,
    StrikeRecord,
    day_start,
    unknown_host,
)

if TYPE_CHECKING:
    from ..budget.services.limits import LimitRefusal

_HOST_FIELDS = {f.name for f in fields(HostRecord)}


def _host(row: Mapping[Any, Any]) -> HostRecord:
    data = {k: v for k, v in row.items() if k in _HOST_FIELDS}
    data["services"] = tuple(data.get("services") or ())
    return HostRecord(**data)


def _ledger(row: Mapping[Any, Any]) -> LedgerRow:
    return LedgerRow(**dict(row))


class SqlFleetStore:
    """The rows of one environment in Postgres. Each call is one transaction. A host writer
    with ``conn`` runs in a savepoint of the caller's transaction instead. ``events`` gets the
    events of ``services/events.py`` after each host change."""

    def __init__(
        self,
        engine: AsyncEngine,
        tables: GpuTables,
        *,
        events: EventBus | None = None,
        environment: str | None = None,
    ) -> None:
        self.engine = engine
        self.tables = tables
        self.events = events
        self.environment = environment

    def _own(self, table: sa.Table) -> sa.ColumnElement[bool]:
        """The filter for the rows of the environment."""
        if self.environment is None:
            return table.c.environment.is_(None)
        return table.c.environment == self.environment

    @asynccontextmanager
    async def _begin(self, conn: AsyncConnection | None) -> AsyncIterator[AsyncConnection]:
        if conn is None:
            async with self.engine.begin() as own:
                yield own
            return
        async with conn.begin_nested():
            yield conn

    async def _insert(self, conn: AsyncConnection, host: HostRecord) -> HostRecord:
        host = replace(host, environment=self.environment)
        values = {**asdict(host), "services": list(host.services)}
        try:
            await conn.execute(sa.insert(self.tables.hosts).values(**values))
        except IntegrityError as error:
            raise LaunchwrightError(
                "gpu.host.exists", f"host {host.id} exists", context={"host": host.id}
            ) from error
        return host

    async def add_host(self, host: HostRecord, *, conn: AsyncConnection | None = None) -> None:
        async with self._begin(conn) as c:
            added = await self._insert(c, host)
        await host_added(self.events, added, conn=conn)

    async def add_host_checked(self, host: HostRecord, check: HostCheck) -> LimitRefusal | None:
        key = f"gpu.limits:{self.tables.hosts.name}:{self.environment or ''}"
        lock = sa.func.pg_advisory_xact_lock(sa.func.hashtextextended(key, 0))
        async with self.engine.begin() as conn:
            await conn.execute(sa.select(lock))
            refusal = check(await self._day_hosts(conn, day_start(host.created_at)))
            if refusal is not None:
                return refusal
            added = await self._insert(conn, host)
        await host_added(self.events, added)
        return None

    async def get_host(self, host_id: str) -> HostRecord | None:
        t = self.tables.hosts
        query = sa.select(t).where(t.c.id == host_id, self._own(t))
        async with self.engine.connect() as conn:
            row = (await conn.execute(query)).mappings().first()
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
                locked = sa.select(t.c.state).where(t.c.id == host_id, self._own(t))
                previous = (await c.execute(locked.with_for_update())).scalar()
            update = (
                sa.update(t).where(t.c.id == host_id, self._own(t)).values(**changes).returning(t)
            )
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
                        .where(t.c.id == host_id, t.c.state == expect_state, self._own(t))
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
        query = sa.select(t).where(self._own(t)).order_by(t.c.created_at, t.c.id)
        if live:
            query = query.where(t.c.state.in_(LIVE_STATES))
        if pool is not None:
            query = query.where(t.c.pool == pool)
        if since is not None:
            query = query.where(t.c.created_at >= since)
        async with self.engine.connect() as conn:
            rows = (await conn.execute(query)).mappings().all()
        return [_host(r) for r in rows]

    async def _day_hosts(self, conn: AsyncConnection, since: datetime) -> list[HostRecord]:
        t = self.tables.hosts
        counts = sa.or_(
            t.c.released_at.is_(None), t.c.released_at >= since, t.c.state.in_(LIVE_STATES)
        )
        query = sa.select(t).where(self._own(t), counts).order_by(t.c.created_at, t.c.id)
        return [_host(r) for r in (await conn.execute(query)).mappings()]

    async def day_hosts(self, since: datetime) -> list[HostRecord]:
        async with self.engine.connect() as conn:
            return await self._day_hosts(conn, since)

    async def unclaimed(self) -> list[HostRecord]:
        t = self.tables.hosts
        query = sa.select(t).where(t.c.environment.is_(None)).order_by(t.c.created_at, t.c.id)
        async with self.engine.connect() as conn:
            return [_host(r) for r in (await conn.execute(query)).mappings()]

    async def claim_rows(self, claims: Mapping[str, RowClaim]) -> int:
        hosts, ledger = self.tables.hosts, self.tables.ledger
        ids: dict[RowClaim, list[str]] = {}
        for host_id, claim in claims.items():
            ids.setdefault(claim, []).append(host_id)
        count = 0
        async with self.engine.begin() as conn:
            for claim, named in ids.items():
                own = hosts.c.id == sa.any_(sa.literal(named, sa.ARRAY(sa.Text)))
                update = (
                    sa.update(hosts)
                    .where(own, hosts.c.environment.is_(None))
                    .values(**asdict(claim))
                    .returning(hosts.c.id)
                )
                taken = list((await conn.execute(update)).scalars())
                count += len(taken)
                spent_by = ledger.c.host_id == sa.any_(sa.literal(taken, sa.ARRAY(sa.Text)))
                values = {
                    "environment": claim.environment,
                    "group": claim.group,
                    "card": claim.card,
                }
                rows = sa.update(ledger).where(spent_by, ledger.c.environment.is_(None))
                await conn.execute(rows.values(**values))
        return count

    async def add_ledger(self, row: LedgerRow) -> None:
        values = {**asdict(row), "environment": self.environment}
        async with self.engine.begin() as conn:
            await conn.execute(sa.insert(self.tables.ledger).values(**values))

    async def ledger(
        self, since: datetime, until: datetime, kind: LedgerKind | None = None
    ) -> list[LedgerRow]:
        t = self.tables.ledger
        span = sa.select(t).where(self._own(t), t.c.at >= since, t.c.at < until)
        query = span.order_by(t.c.at, t.c.id)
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

    async def write_state(
        self, at: datetime, state: Mapping[str, Any], jobs_table: str | None
    ) -> None:
        t = self.tables.fleet_state
        values = {"at": at, "jobs_table": jobs_table, "state": dict(state)}
        insert = pg_insert(t).values(environment=self.environment or "", **values)
        async with self.engine.begin() as conn:
            await conn.execute(
                insert.on_conflict_do_update(index_elements=[t.c.environment], set_=values)
            )

    async def read_state(self, environment: str | None = None) -> FleetStateRow | None:
        t = self.tables.fleet_state
        query = sa.select(t).where(t.c.environment == (environment or self.environment or ""))
        async with self.engine.connect() as conn:
            row = (await conn.execute(query)).mappings().first()
        return None if row is None else FleetStateRow(**dict(row))

    async def jobs_owner(self, jobs_table: str) -> str | None:
        t = self.tables.fleet_state
        named = sa.select(t.c.environment).where(t.c.jobs_table == jobs_table)
        async with self.engine.connect() as conn:
            owner: str | None = await conn.scalar(named.order_by(t.c.at.desc()).limit(1))
        return owner

    async def mark_limit(
        self, day: str, level: str, name: str, kind: LimitEventKind, at: datetime
    ) -> bool:
        t = self.tables.limit_events
        key = {"environment": self.environment or "", "day": day, "level": level, "name": name}
        insert = pg_insert(t).values(**key, kind=kind, at=at).on_conflict_do_nothing()
        async with self.engine.begin() as conn:
            row = (await conn.execute(insert.returning(t.c.kind))).first()
        return row is not None

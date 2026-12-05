"""The SQL of ``proxy.exits``: the sync writes, the probe readings and the status counts. The
statements are those of the TS ``ExitStore``."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from launchwright.proxy.services.exit_rows import ExitRow
from launchwright.proxy.services.joined import Executor, Joined
from launchwright.proxy.tables import ProxyTables
from sqlalchemy.ext.asyncio import AsyncConnection


@dataclass(frozen=True)
class ChangedExit:
    """A row whose values change. ``bump`` adds 1 to ``revision``: a new endpoint or secret."""

    values: dict[str, Any]
    bump: bool


@dataclass(frozen=True)
class StatusCounts:
    """The counts of ``status()``: no address and no secret."""

    exits: list[tuple[str, str | None, int]]
    live: list[tuple[str, str, int]]
    bans: list[tuple[str, int]]


class ExitStore:
    def __init__(self, engine: Executor, tables: ProxyTables) -> None:
        self._engine = engine
        self._t = tables

    def on(self, conn: AsyncConnection | None) -> ExitStore:
        """This store on the transaction of ``conn``, or itself without one."""
        return self if conn is None else ExitStore(Joined(conn), self._t)

    async def get(self, exit_id: str) -> ExitRow | None:
        e = self._t.exits
        async with self._engine.connect() as conn:
            row = (await conn.execute(sa.select(e).where(e.c.id == exit_id))).mappings().first()
        return None if row is None else ExitRow.of(row)

    async def of(self, profile: str) -> list[ExitRow]:
        """Every row of a profile, valid or not."""
        e = self._t.exits
        stmt = sa.select(e).where(e.c.profile == profile).order_by(e.c.id)
        async with self._engine.connect() as conn:
            return [ExitRow.of(r) for r in (await conn.execute(stmt)).mappings()]

    async def upsert(
        self,
        added: Sequence[dict[str, Any]],
        changed: Sequence[ChangedExit],
        seen: Sequence[str],
        now: datetime,
    ) -> None:
        """Write new and changed rows and mark the listed rows seen, in one transaction. A ban
        lives in its own table, so no write here clears it."""
        e = self._t.exits
        async with self._engine.begin() as conn:
            if added:
                await conn.execute(sa.insert(e), list(added))
            for change in changed:
                values = {k: v for k, v in change.values.items() if k != "id"}
                if change.bump:
                    values["revision"] = e.c.revision + 1
                await conn.execute(sa.update(e).where(e.c.id == change.values["id"]).values(values))
            if seen:
                await conn.execute(
                    sa.update(e)
                    .where(e.c.id.in_(list(seen)))
                    .values(valid=True, last_seen_at=now, updated_at=now)
                )

    async def invalidate(self, ids: Sequence[str], now: datetime) -> int:
        """Mark rows invalid and release their live assignments as ``exit_invalid``. Return the
        released count."""
        if not ids:
            return 0
        a, e = self._t.assignments, self._t.exits
        async with self._engine.begin() as conn:
            await conn.execute(
                sa.update(e).where(e.c.id.in_(list(ids))).values(valid=False, updated_at=now)
            )
            released = await conn.execute(
                sa.update(a)
                .where(a.c.exit_id.in_(list(ids)), a.c.released_at.is_(None))
                .values(released_at=now, release_reason="exit_invalid")
                .returning(a.c.id)
            )
            return len(released.all())

    async def observe(self, exit_id: str, exit_ip: str, country: str | None, now: datetime) -> None:
        """Write what a passing probe saw. A new exit address adds 1 to ``revision``."""
        e = self._t.exits
        values: dict[str, Any] = {
            "exit_ip": exit_ip,
            "revision": sa.case(
                (e.c.exit_ip.is_distinct_from(exit_ip), e.c.revision + 1), else_=e.c.revision
            ),
            "updated_at": now,
        }
        if country is not None:
            values["country"] = country
        async with self._engine.begin() as conn:
            await conn.execute(sa.update(e).where(e.c.id == exit_id).values(values))

    async def rotated(
        self, exit_id: str, *, exit_ip: str | None, host: str, port: int, now: datetime
    ) -> None:
        """Replace the endpoint of a row after a rotation and add 1 to ``revision``."""
        e = self._t.exits
        async with self._engine.begin() as conn:
            await conn.execute(
                sa.update(e)
                .where(e.c.id == exit_id)
                .values(
                    exit_ip=exit_ip, host=host, port=port, revision=e.c.revision + 1, updated_at=now
                )
            )

    async def status(self) -> StatusCounts:
        a, b, e = self._t.assignments, self._t.bans, self._t.exits
        n = sa.func.count()
        exits = (
            sa.select(e.c.profile, e.c.country, n)
            .where(e.c.valid.is_(True))
            .group_by(e.c.profile, e.c.country)
            .order_by(e.c.profile, e.c.country)
        )
        live = (
            sa.select(e.c.profile, a.c.task, n)
            .select_from(a)
            .join(e, e.c.id == a.c.exit_id)
            .where(a.c.released_at.is_(None))
            .group_by(e.c.profile, a.c.task)
            .order_by(e.c.profile, a.c.task)
        )
        bans = (
            sa.select(e.c.profile, n)
            .select_from(b)
            .join(e, e.c.id == b.c.exit_id)
            .group_by(e.c.profile)
            .order_by(e.c.profile)
        )
        async with self._engine.connect() as conn:
            return StatusCounts(
                [(r[0], r[1], int(r[2])) for r in await conn.execute(exits)],
                [(r[0], r[1], int(r[2])) for r in await conn.execute(live)],
                [(r[0], int(r[1])) for r in await conn.execute(bans)],
            )

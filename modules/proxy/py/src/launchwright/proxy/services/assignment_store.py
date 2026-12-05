"""The SQL of assignments and bans. The statements are those of the TS
``AssignmentStore``."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from launchwright.proxy.services.exit_rows import ExitRow
from launchwright.proxy.services.joined import Executor, Joined
from launchwright.proxy.tables import ProxyTables
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

type ReleaseReason = Literal["exit_invalid", "exit_expired", "banned", "chain_changed", "released"]


@dataclass(frozen=True)
class AssignmentRow:
    id: int
    exit_id: str
    task: str
    holder: str
    assigned_at: datetime
    released_at: datetime | None
    release_reason: str | None


@dataclass(frozen=True)
class ExitLoad:
    """A valid, unexpired, unbanned exit of a profile, with its live load in one task."""

    exit: ExitRow
    load: int


@dataclass(frozen=True)
class LoadRow:
    """The live assignments of one task on one exit."""

    exit_id: str
    profile: str
    country: str | None
    live: int


@dataclass(frozen=True)
class ReleasedRow:
    """An assignment that a release or a ban ended."""

    id: int
    holder: str
    task: str
    exit_id: str


@dataclass(frozen=True)
class Written:
    """The new row of ``write``. ``old_released`` is False when another call released the old
    row first."""

    row: AssignmentRow
    old_released: bool


@dataclass(frozen=True)
class BanResult:
    """``banned`` is False when the ban existed already."""

    banned: bool
    released: list[ReleasedRow]


@dataclass(frozen=True)
class OldRow:
    """The live row that a new assignment replaces, and why it goes."""

    id: int
    reason: ReleaseReason


def _subjects(subject: str | None) -> list[str]:
    """The subjects whose bans apply to a request: the whole task, and the request subject."""
    return ["", subject] if subject else [""]


def _assignment(row: Mapping[Any, Any]) -> AssignmentRow:
    return AssignmentRow(**{name: row[name] for name in AssignmentRow.__dataclass_fields__})


def _released(row: Mapping[Any, Any]) -> ReleasedRow:
    return ReleasedRow(row["id"], row["holder"], row["task"], row["exit_id"])


class AssignmentStore:
    """Reads and writes ``proxy.assignments`` and ``proxy.bans``."""

    def __init__(self, engine: Executor, tables: ProxyTables) -> None:
        self._engine = engine
        self._t = tables

    def on(self, conn: AsyncConnection | None) -> AssignmentStore:
        """This store on the transaction of ``conn``, or itself without one."""
        return self if conn is None else AssignmentStore(Joined(conn), self._t)

    def _released_columns(self) -> tuple[sa.ColumnElement[Any], ...]:
        a = self._t.assignments
        return (a.c.id, a.c.holder, a.c.task, a.c.exit_id)

    async def live(self, task: str, holder: str) -> tuple[AssignmentRow, ExitRow] | None:
        """The live assignment of a holder in a task, with its exit row."""
        a, e = self._t.assignments, self._t.exits
        stmt = (
            sa.select(*a.c, *(c.label(f"x_{c.name}") for c in e.c))
            .select_from(a)
            .join(e, e.c.id == a.c.exit_id)
            .where(a.c.task == task, a.c.holder == holder, a.c.released_at.is_(None))
        )
        async with self._engine.connect() as conn:
            row = (await conn.execute(stmt)).mappings().first()
        if row is None:
            return None
        exit_row = ExitRow.of({c.name: row[f"x_{c.name}"] for c in e.c})
        return _assignment(row), exit_row

    async def banned(self, exit_id: str, task: str, subject: str | None) -> bool:
        b = self._t.bans
        stmt = (
            sa.select(b.c.exit_id)
            .where(b.c.exit_id == exit_id, b.c.task == task, b.c.subject.in_(_subjects(subject)))
            .limit(1)
        )
        async with self._engine.connect() as conn:
            return (await conn.execute(stmt)).first() is not None

    async def previous_ip(self, task: str, holder: str) -> str | None:
        """The exit address of the newest assignment of a holder in a task: the live one first."""
        a, e = self._t.assignments, self._t.exits
        stmt = (
            sa.select(e.c.exit_ip)
            .select_from(a)
            .join(e, e.c.id == a.c.exit_id)
            .where(a.c.task == task, a.c.holder == holder)
            .order_by(a.c.released_at.desc().nulls_first(), a.c.id.desc())
            .limit(1)
        )
        async with self._engine.connect() as conn:
            value = (await conn.execute(stmt)).scalar()
        return value if isinstance(value, str) else None

    async def candidates(
        self, task: str, profiles: Sequence[str], subject: str | None, now: datetime
    ) -> list[ExitLoad]:
        """The candidates of inventory profiles: valid, unexpired, unbanned exits."""
        if not profiles:
            return []
        a, b, e = self._t.assignments, self._t.bans, self._t.exits
        live = (
            sa.select(a.c.exit_id, sa.func.count().label("n"))
            .where(a.c.task == task, a.c.released_at.is_(None))
            .group_by(a.c.exit_id)
            .subquery("live")
        )
        bans = sa.select(sa.literal(1)).where(
            b.c.exit_id == e.c.id, b.c.task == task, b.c.subject.in_(_subjects(subject))
        )
        stmt = (
            sa.select(*e.c, sa.func.coalesce(live.c.n, 0).label("load"))
            .select_from(e.outerjoin(live, live.c.exit_id == e.c.id))
            .where(
                e.c.profile.in_(list(profiles)),
                e.c.valid.is_(True),
                sa.or_(e.c.expires_at.is_(None), e.c.expires_at > now),
                ~sa.exists(bans),
            )
        )
        async with self._engine.connect() as conn:
            rows = (await conn.execute(stmt)).mappings().all()
        return [ExitLoad(ExitRow.of(r), int(r["load"])) for r in rows]

    async def taken_sessions(
        self, profile: str, task: str, subject: str | None, now: datetime
    ) -> list[str]:
        """The external ids that a new session of a gateway profile must not take: the live
        sessions of every task, and the sessions banned for this task."""
        a, b, e = self._t.assignments, self._t.bans, self._t.exits
        stmt = (
            sa.select(e.c.external_id)
            .distinct()
            .select_from(
                e.outerjoin(a, sa.and_(a.c.exit_id == e.c.id, a.c.released_at.is_(None))).outerjoin(
                    b,
                    sa.and_(
                        b.c.exit_id == e.c.id,
                        b.c.task == task,
                        b.c.subject.in_(_subjects(subject)),
                    ),
                )
            )
            .where(
                e.c.profile == profile,
                sa.or_(
                    sa.and_(
                        a.c.id.is_not(None),
                        sa.or_(e.c.expires_at.is_(None), e.c.expires_at > now),
                    ),
                    b.c.exit_id.is_not(None),
                ),
            )
        )
        async with self._engine.connect() as conn:
            return [str(v) for v in (await conn.execute(stmt)).scalars()]

    async def write(
        self,
        *,
        task: str,
        holder: str,
        exit_id: str,
        now: datetime,
        mint: dict[str, Any] | None = None,
        max_per_exit: int | None = None,
        old: OldRow | None = None,
    ) -> Written:
        """In one transaction: write a minted exit, lock the exit row, check
        ``max_per_exit``, release the old row and insert the new one. A lost race raises: a
        unique violation of the live index, or ``proxy.assign.full``."""
        a, e = self._t.assignments, self._t.exits
        async with self._engine.begin() as conn:
            if mint is not None:
                # The id comes from the profile and the external id, so the conflict row has it.
                stmt = insert(e).values(mint)
                await conn.execute(
                    stmt.on_conflict_do_update(
                        index_elements=[e.c.profile, e.c.external_id],
                        set_={**mint, "revision": e.c.revision + 1},
                    )
                )
            await conn.execute(sa.select(e.c.id).where(e.c.id == exit_id).with_for_update())
            if max_per_exit is not None:
                count = (
                    await conn.execute(
                        sa.select(sa.func.count()).where(
                            a.c.task == task, a.c.exit_id == exit_id, a.c.released_at.is_(None)
                        )
                    )
                ).scalar_one()
                if count >= max_per_exit:
                    raise LaunchwrightError(
                        "proxy.assign.full",
                        f'Exit {exit_id} holds {max_per_exit} live assignments of task "{task}"',
                        context={"task": task, "exit": exit_id},
                    )
            old_released = old is not None and await self.release_row(
                old.id, old.reason, now, conn
            )
            row = (
                await conn.execute(
                    sa.insert(a)
                    .values(exit_id=exit_id, task=task, holder=holder, assigned_at=now)
                    .returning(*a.c)
                )
            ).one()
        return Written(_assignment(row._mapping), old_released)

    async def release_row(
        self, row_id: int, reason: ReleaseReason, now: datetime, conn: AsyncConnection | None = None
    ) -> bool:
        """Release one live row. False when it was released already."""
        a = self._t.assignments
        stmt = (
            sa.update(a)
            .where(a.c.id == row_id, a.c.released_at.is_(None))
            .values(released_at=now, release_reason=reason)
            .returning(a.c.id)
        )
        if conn is not None:
            return (await conn.execute(stmt)).first() is not None
        async with self._engine.begin() as own:
            return (await own.execute(stmt)).first() is not None

    async def release(
        self, task: str, holder: str, reason: ReleaseReason, now: datetime
    ) -> ReleasedRow | None:
        """Release the live row of a holder in a task. None when there was none."""
        a = self._t.assignments
        stmt = (
            sa.update(a)
            .where(a.c.task == task, a.c.holder == holder, a.c.released_at.is_(None))
            .values(released_at=now, release_reason=reason)
            .returning(*self._released_columns())
        )
        async with self._engine.begin() as conn:
            row = (await conn.execute(stmt)).mappings().first()
        return None if row is None else _released(row)

    async def ban(
        self, exit_id: str, task: str, subject: str, reason: str, now: datetime
    ) -> BanResult:
        """Write a ban. A ban of the whole task (``subject`` ``''``) also releases every live row
        of the task on the exit, as ``banned``."""
        a, b = self._t.assignments, self._t.bans
        async with self._engine.begin() as conn:
            added = await conn.execute(
                insert(b)
                .values(exit_id=exit_id, task=task, subject=subject, reason=reason, banned_at=now)
                .on_conflict_do_nothing()
                .returning(b.c.exit_id)
            )
            banned = added.first() is not None
            if subject != "":
                return BanResult(banned, [])
            released = await conn.execute(
                sa.update(a)
                .where(a.c.exit_id == exit_id, a.c.task == task, a.c.released_at.is_(None))
                .values(released_at=now, release_reason="banned")
                .returning(*self._released_columns())
            )
            return BanResult(banned, [_released(r) for r in released.mappings()])

    async def load(self, task: str) -> list[LoadRow]:
        """The live assignments per exit inside one task, with profile and country."""
        a, e = self._t.assignments, self._t.exits
        stmt = (
            sa.select(e.c.id, e.c.profile, e.c.country, sa.func.count().label("live"))
            .select_from(a)
            .join(e, e.c.id == a.c.exit_id)
            .where(a.c.task == task, a.c.released_at.is_(None))
            .group_by(e.c.id, e.c.profile, e.c.country)
            .order_by(e.c.id)
        )
        async with self._engine.connect() as conn:
            rows = (await conn.execute(stmt)).all()
        return [LoadRow(r.id, r.profile, r.country, int(r.live)) for r in rows]

"""Schedules: a job kind that runs on a cron, dispatched by one leader.

TS twin: ``services/schedule.mts``. Both sides use the table ``queue_schedules`` and the leader
lock ``queue.scheduler.<app>`` (``queue.scheduler`` without an app). A leader moves the row past a
due slot only while the row still names it, and both sides name a slot the same way in the dedupe
key, so one slot runs once even when two apps or a TS and a Python scheduler share the database.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import psycopg
from launchwright.kernel import LaunchwrightError, libpq_url
from psycopg import sql
from psycopg.rows import DictRow, dict_row

from ..drivers.queue.contract import is_job_kind
from .leader import LeaderLock

_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
#: The search for a due time stops after this many steps. A cron that matches no time (30 Feb)
#: raises ``queue.schedule.cron``.
_MAX_STEPS = 100_000


@dataclass(frozen=True)
class Cron:
    """A parsed cron in UTC: 5 fields, or 6 with seconds first."""

    text: str
    seconds: frozenset[int]
    minutes: frozenset[int]
    hours: frozenset[int]
    days: frozenset[int]
    months: frozenset[int]
    weekdays: frozenset[int]
    any_day: bool
    any_weekday: bool

    def day_matches(self, moment: datetime) -> bool:
        """The day-of-month and day-of-week rule: when both are set, either one matches."""
        dom = moment.day in self.days
        dow = (moment.isoweekday() % 7) in self.weekdays
        if self.any_day:
            return dow
        if self.any_weekday:
            return dom
        return dom or dow


def _cron_error(cron: str, reason: str) -> LaunchwrightError:
    return LaunchwrightError(
        "queue.schedule.cron", f'Cron "{cron}" is invalid: {reason}', context={"cron": cron}
    )


def _field(cron: str, text: str, low: int, high: int, names: list[str]) -> frozenset[int]:
    def number(token: str) -> int:
        lowered = token.lower()
        if lowered in names:
            return names.index(lowered) + (1 if names is _MONTHS else 0)
        if not token.isdigit():
            raise _cron_error(cron, f'"{token}" is not a number')
        return int(token)

    out: set[int] = set()
    for part in text.split(","):
        body, _, step_text = part.partition("/")
        step = int(step_text) if step_text.isdigit() else 1
        if (step_text and not step_text.isdigit()) or step < 1:
            raise _cron_error(cron, f'"{part}" has a bad step')
        if body in ("*", "?"):
            start, end = low, high
        elif "-" in body:
            first, _, last = body.partition("-")
            start, end = number(first), number(last)
        else:
            start = number(body)
            end = high if step_text else start
        if not low <= start <= end <= high:
            raise _cron_error(cron, f'"{part}" is outside {low}-{high}')
        out.update(range(start, end + 1, step))
    return frozenset(out)


def parse_cron(cron: str) -> Cron:
    """Parse a cron of 5 fields, or 6 with seconds first. Names work for months and days, and
    day 7 is Sunday. Raise ``queue.schedule.cron``."""
    parts = cron.split()
    if len(parts) not in (5, 6):
        raise _cron_error(cron, "it needs 5 fields, or 6 with seconds first")
    if len(parts) == 5:
        parts = ["0", *parts]
    weekdays = _field(cron, parts[5], 0, 7, _DAYS)
    return Cron(
        text=cron,
        seconds=_field(cron, parts[0], 0, 59, []),
        minutes=_field(cron, parts[1], 0, 59, []),
        hours=_field(cron, parts[2], 0, 23, []),
        days=_field(cron, parts[3], 1, 31, []),
        months=_field(cron, parts[4], 1, 12, _MONTHS),
        weekdays=frozenset(d % 7 for d in weekdays),
        any_day=parts[3] in ("*", "?"),
        any_weekday=parts[5] in ("*", "?"),
    )


def next_run(cron: str | Cron, after: datetime) -> datetime:
    """The first time after ``after`` (strictly later) that ``cron`` gives, in UTC."""
    c = cron if isinstance(cron, Cron) else parse_cron(cron)
    t = after.astimezone(UTC).replace(microsecond=0) + timedelta(seconds=1)
    for _ in range(_MAX_STEPS):
        if t.month not in c.months:
            year, month = (t.year + 1, 1) if t.month == 12 else (t.year, t.month + 1)
            t = t.replace(year=year, month=month, day=1, hour=0, minute=0, second=0)
        elif not c.day_matches(t):
            t = (t + timedelta(days=1)).replace(hour=0, minute=0, second=0)
        elif t.hour not in c.hours:
            t = (t + timedelta(hours=1)).replace(minute=0, second=0)
        elif t.minute not in c.minutes:
            t = (t + timedelta(minutes=1)).replace(second=0)
        elif t.second not in c.seconds:
            t += timedelta(seconds=1)
        else:
            return t
    raise _cron_error(c.text, "it gives no time")


def slot_key(name: str, slot: datetime) -> str:
    """The dedupe key of one slot: ``schedule:<name>:<ISO time with milliseconds>Z``, as TS
    ``Date.toISOString`` writes it."""
    stamp = slot.astimezone(UTC)
    return f"schedule:{name}:{stamp.strftime('%Y-%m-%dT%H:%M:%S')}.{stamp.microsecond // 1000:03d}Z"


@dataclass(frozen=True)
class Schedule:
    name: str
    cron: Cron
    kind: str


#: Dispatch one job of ``kind`` with the dedupe key of its slot. Return the job id.
type ScheduleDispatch = Callable[[str, str], Awaitable[str]]

#: Dispatch one job of ``kind`` with the dedupe key of its slot on ``conn``, the open transaction
#: of the slot claim, for example ``manager.dispatch(job, {}, dedupe_key=key, conn=conn)``.
type ScheduleTxDispatch = Callable[[str, str, psycopg.AsyncConnection[DictRow]], Awaitable[str]]

type Connect = Callable[[], Awaitable[psycopg.AsyncConnection[DictRow]]]


def scheduler_lock_name(app: str | None = None) -> str:
    """The leader lock name of the scheduler of ``app``: ``queue.scheduler.<app>``, or
    ``queue.scheduler`` without an app."""
    return f"queue.scheduler.{app}" if app else "queue.scheduler"


class Scheduler:
    """Dispatches due schedules. Only the holder of the scheduler lock of ``app`` dispatches.

    ``lock`` replaces that lock. Two apps on one database hold two locks, so each app runs its own
    schedules. A new schedule first runs at its next due time, not at once. A missed slot runs
    once, then the schedule moves to the next due time after now.

    With ``dispatch_in``, the claim of a slot and its job commit in one transaction (a driver with
    job rows in the schedule database). Without it, ``dispatch`` runs first with the dedupe key of
    the slot and the row moves after it, so a crash between the two runs the slot again.
    """

    def __init__(
        self,
        url: str,
        dispatch: ScheduleDispatch,
        *,
        table: str = "queue_schedules",
        app: str | None = None,
        lock: LeaderLock | None = None,
        connect: Connect | None = None,
        logger: logging.Logger | None = None,
        dispatch_in: ScheduleTxDispatch | None = None,
    ) -> None:
        self._url = url
        self._dispatch = dispatch
        self._dispatch_in = dispatch_in
        self._table = sql.Identifier(table)
        self.lock = lock or LeaderLock(scheduler_lock_name(app), url)
        self._connect = connect
        self._log = logger or logging.getLogger("launchwright.queue")
        self._schedules: dict[str, Schedule] = {}

    def add(self, name: str, cron: str, kind: str) -> None:
        """Register a schedule. A second call with the same name replaces it."""
        if not name:
            raise LaunchwrightError("queue.schedule.name", "A schedule needs a name.")
        if not is_job_kind(kind):
            raise LaunchwrightError(
                "queue.schedule.kind", f"job kind '{kind}' is invalid", context={"kind": kind}
            )
        self._schedules[name] = Schedule(name, parse_cron(cron), kind)

    def remove(self, name: str) -> None:
        """Remove a schedule. The table row stays."""
        self._schedules.pop(name, None)

    @property
    def leading(self) -> bool:
        return self.lock.held

    @asynccontextmanager
    async def _conn(self) -> AsyncIterator[psycopg.AsyncConnection[DictRow]]:
        if self._connect is not None:
            conn = await self._connect()
        else:
            conn = await psycopg.AsyncConnection.connect(
                libpq_url(self._url), autocommit=True, row_factory=dict_row
            )
        async with conn:
            yield conn

    def _q(self, text: str) -> sql.Composed:
        return sql.SQL(text).format(t=self._table)

    async def tick(self, now: datetime) -> int:
        """One pass over the schedules, with one read of their rows.

        Return the number of dispatched jobs.
        """
        if not await self.lock.acquire():
            return 0
        registered = list(self._schedules.values())
        if not registered:
            return 0
        dispatched = 0
        async with self._conn() as conn:
            cur = await conn.execute(
                self._q(
                    "SELECT name, cron, kind, next_run_at, last_run_at FROM {t}"
                    " WHERE name = ANY(%s)"
                ),
                ([s.name for s in registered],),
            )
            rows = {row["name"]: row for row in await cur.fetchall()}
            for s in registered:
                row = rows.get(s.name)
                stale = row is None or row["cron"] != s.cron.text or row["kind"] != s.kind
                if stale or row is None or row["next_run_at"] is None:
                    await self._store(conn, s, row, now)
                elif row["next_run_at"] <= now and await self._run(conn, s, row, now):
                    dispatched += 1
        return dispatched

    async def _store(
        self,
        conn: psycopg.AsyncConnection[DictRow],
        s: Schedule,
        row: DictRow | None,
        now: datetime,
    ) -> None:
        """Write the row of a new or changed schedule with its next due time after ``now``.

        A changed row logs ``queue.schedule.changed``: a repeated log names two apps that register
        one name differently.
        """
        if row is not None and (row["cron"] != s.cron.text or row["kind"] != s.kind):
            self._log.warning(
                "queue.schedule.changed schedule=%s cron=%s kind=%s previous_cron=%s"
                " previous_kind=%s",
                *(s.name, s.cron.text, s.kind, row["cron"], row["kind"]),
            )
        await conn.execute(
            self._q(
                "INSERT INTO {t} (name, cron, kind, next_run_at) VALUES"
                " (%(name)s, %(cron)s, %(kind)s, %(next)s) ON CONFLICT (name) DO"
                " UPDATE SET cron = excluded.cron, kind = excluded.kind,"
                " next_run_at = excluded.next_run_at, updated_at = now()"
            ),
            {"name": s.name, "cron": s.cron.text, "kind": s.kind, "next": next_run(s.cron, now)},
        )

    async def _run(
        self, conn: psycopg.AsyncConnection[DictRow], s: Schedule, row: DictRow, now: datetime
    ) -> bool:
        """Dispatch the due slot of ``row`` and move the row to its next due time after ``now``,
        only while the row still names the slot. False when another leader moved it first.

        A failed or cancelled dispatch leaves the slot due, so the next tick dispatches it again.
        """
        slot: datetime = row["next_run_at"]
        key = slot_key(s.name, slot)
        move = self._q(
            "UPDATE {t} SET last_run_at = %(last)s, next_run_at = %(to)s, updated_at = now()"
            " WHERE name = %(name)s AND next_run_at = %(at)s RETURNING name"
        )
        params = {"last": slot, "to": next_run(s.cron, now), "name": s.name, "at": slot}
        if self._dispatch_in is not None:
            async with conn.transaction():
                if await (await conn.execute(move, params)).fetchone() is None:
                    return False
                await self._dispatch_in(s.kind, key, conn)
        else:
            await self._dispatch(s.kind, key)
            if await (await conn.execute(move, params)).fetchone() is None:
                return False
        self._log.debug("queue.schedule.dispatched schedule=%s kind=%s", s.name, s.kind)
        return True

    async def stop(self) -> None:
        """Give the leader lock back."""
        await self.lock.release()

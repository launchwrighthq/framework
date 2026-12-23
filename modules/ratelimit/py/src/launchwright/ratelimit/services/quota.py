"""Quota writers and ``usage`` on the Postgres store: a builder and two runners each.

A runner executes the statements in the session or connection of the caller. It never commits
and never rolls back, so the holds commit or roll back with the work of the caller.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal

from launchwright.kernel import LaunchwrightError
from launchwright.ratelimit.services.facts import facts_text
from launchwright.ratelimit.services.quota_plan import (
    QuotaInput,
    QuotaItem,
    QuotaLine,
    Quotas,
    QuotaTables,
    check_tz,
)
from launchwright.ratelimit.services.quota_sql import (
    ensure_windows_sql,
    refund_sql,
    reserve_sql,
    settle_sql,
    states_sql,
    usage_sql,
)
from sqlalchemy import Connection, Executable, RowMapping, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session

SyncSession = Session | Connection
AsyncRunner = AsyncSession | AsyncConnection


@dataclass(frozen=True)
class QuotaUsage:
    """The day window of one subject, as the TS ``usage`` gives it.

    ``day`` is the local day ``YYYY-MM-DD``. ``reset_at`` is the next local midnight in
    milliseconds since the epoch.
    """

    policy: str
    day: str
    limit: int
    used: int
    held: int
    remaining: int
    reset_at: int
    subject: str = field(default="", compare=False)


@dataclass(frozen=True)
class QuotaHeld:
    """Every window is held. ``id`` names the reservation for ``commit`` and ``release``.

    ``windows`` holds the window of each item and of its parents, in that order, with the new hold.
    """

    id: str
    refused: Literal[False] = False
    windows: tuple[QuotaUsage, ...] = field(default=(), compare=False)


@dataclass(frozen=True)
class QuotaRefused:
    """A window has no room, and nothing is held. ``policy`` is the quota whose window ends last.
    ``windows`` holds the windows of the reserve as the refusal found them."""

    retry_after_ms: int
    policy: str
    refused: Literal[True] = True
    windows: tuple[QuotaUsage, ...] = field(default=(), compare=False)


QuotaAnswer = QuotaHeld | QuotaRefused


EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def build_reserve(
    lines: Sequence[QuotaLine],
    *,
    reservation_id: str,
    owner: str,
    at: datetime,
    tables: QuotaTables,
) -> list[Executable]:
    """The statements of one reserve. The last one gives one row per window. No I/O."""
    payload = json.dumps([_line(x) for x in lines])
    rid = _id(reservation_id)
    return [
        text(ensure_windows_sql(tables)).bindparams(lines=payload, at=at),
        text(reserve_sql(tables)).bindparams(
            lines=payload, at=at, n=len(lines), id=rid, owner=owner
        ),
    ]


def build_usage(
    policy: str, subject: str, *, tz: str, at: datetime, tables: QuotaTables
) -> list[Executable]:
    """Reads the window of ``subject`` for its local day at ``at``. No I/O."""
    sql = usage_sql(tables)
    return [text(sql).bindparams(policy=policy, subject=subject, tz=check_tz(tz), at=at)]


def build_commit(reservation_id: str, *, at: datetime, tables: QuotaTables) -> list[Executable]:
    """Moves the holds of a reservation to used. A late commit of a released hold counts. No I/O."""
    sql = settle_sql(tables, commit=True)
    return [text(sql).bindparams(id=_id(reservation_id), at=at, to="committed")]


def build_release(reservation_id: str, *, at: datetime, tables: QuotaTables) -> list[Executable]:
    """Drops the open holds of a reservation. No I/O."""
    sql = settle_sql(tables, commit=False)
    return [text(sql).bindparams(id=_id(reservation_id), at=at, to="released")]


def build_refund(
    reservation_id: str, *, cost: int | None = None, at: datetime, tables: QuotaTables
) -> list[Executable]:
    """Lowers ``used`` of each window of a committed reservation by ``cost``, or by all that is
    left. Raises ``ratelimit.cost``. No I/O."""
    if cost is not None and cost < 1:
        raise LaunchwrightError(
            "ratelimit.cost", f"A quota refund gives back a positive integer, not {cost}."
        )
    return [text(refund_sql(tables)).bindparams(id=_id(reservation_id), at=at, cost=cost)]


def reserve_sync(
    session: SyncSession, quotas: Quotas, items: Iterable[QuotaInput], *, owner: str
) -> QuotaAnswer:
    """Holds every item and its parents in the local day of each, or nothing."""
    rid, at, lines, statements = _reserve(quotas, items, owner)
    return _answer(rid, at, lines, _execute_sync(session, "reserve", statements))


async def reserve(
    session: AsyncRunner, quotas: Quotas, items: Iterable[QuotaInput], *, owner: str
) -> QuotaAnswer:
    """The async form of ``reserve_sync``."""
    rid, at, lines, statements = _reserve(quotas, items, owner)
    return _answer(rid, at, lines, await _execute(session, "reserve", statements))


def commit_sync(session: SyncSession, quotas: Quotas, reservation_id: str) -> bool:
    """A second commit changes nothing and returns False. Raises
    ``ratelimit.quota.reservation.unknown``."""
    statements = build_commit(reservation_id, at=quotas.now(), tables=quotas.tables)
    return _settle_sync(session, quotas, reservation_id, "commit", statements)


async def commit(session: AsyncRunner, quotas: Quotas, reservation_id: str) -> bool:
    """The async form of ``commit_sync``."""
    statements = build_commit(reservation_id, at=quotas.now(), tables=quotas.tables)
    return await _settle(session, quotas, reservation_id, "commit", statements)


def release_sync(session: SyncSession, quotas: Quotas, reservation_id: str) -> bool:
    """A committed or expired hold stays, and the call returns False. Raises
    ``ratelimit.quota.reservation.unknown``."""
    statements = build_release(reservation_id, at=quotas.now(), tables=quotas.tables)
    return _settle_sync(session, quotas, reservation_id, "release", statements)


async def release(session: AsyncRunner, quotas: Quotas, reservation_id: str) -> bool:
    """The async form of ``release_sync``."""
    statements = build_release(reservation_id, at=quotas.now(), tables=quotas.tables)
    return await _settle(session, quotas, reservation_id, "release", statements)


def refund_sync(
    session: SyncSession, quotas: Quotas, reservation_id: str, *, cost: int | None = None
) -> bool:
    """Gives a committed reservation back to its windows. Returns False when nothing went back.

    A second full refund changes nothing, and parts never add up to more than the committed cost.
    Two calls with a ``cost`` are two refunds, so record the reason of each in this transaction.
    Raises ``ratelimit.quota.reservation.unknown``.
    """
    return refund_cost_sync(session, quotas, reservation_id, cost=cost) > 0


async def refund(
    session: AsyncRunner, quotas: Quotas, reservation_id: str, *, cost: int | None = None
) -> bool:
    """The async form of ``refund_sync``."""
    return await refund_cost(session, quotas, reservation_id, cost=cost) > 0


def usage_sync(
    session: SyncSession,
    quotas: Quotas,
    policy: str,
    subject: str,
    *,
    tz: str = "UTC",
    vars: Mapping[str, str] | None = None,
    scope: Mapping[str, str] | None = None,
) -> QuotaUsage:
    """The window of ``subject`` under quota ``policy`` for its local day now. Parents do not
    count. ``vars`` fill the key of a config limit, and ``scope`` is the scope of its read."""
    limit = _limit(quotas, policy, subject, tz, vars, scope)
    statements = build_usage(policy, subject, tz=tz, at=quotas.now(), tables=quotas.tables)
    return _usage(policy, subject, limit, _execute_sync(session, "usage", statements))


async def usage(
    session: AsyncRunner,
    quotas: Quotas,
    policy: str,
    subject: str,
    *,
    tz: str = "UTC",
    vars: Mapping[str, str] | None = None,
    scope: Mapping[str, str] | None = None,
) -> QuotaUsage:
    """The async form of ``usage_sync``."""
    limit = _limit(quotas, policy, subject, tz, vars, scope)
    statements = build_usage(policy, subject, tz=tz, at=quotas.now(), tables=quotas.tables)
    return _usage(policy, subject, limit, await _execute(session, "usage", statements))


def _limit(
    quotas: Quotas,
    policy: str,
    subject: str,
    tz: str,
    vars: Mapping[str, str] | None,
    scope: Mapping[str, str] | None,
) -> int:
    item = QuotaItem(policy, subject, tz=tz, vars=vars or {}, scope=scope or {})
    return quotas.limit(policy, quotas.quota(policy), item)


def _usage(policy: str, subject: str, limit: int, rows: Sequence[RowMapping]) -> QuotaUsage:
    if not rows:
        raise LaunchwrightError(
            "ratelimit.quota.store", "Quota usage returned no row.", context={"op": "usage"}
        )
    return _window(policy, subject, limit, rows[0])


def _window(
    policy: str, subject: str, limit: int, row: RowMapping, *, added: int = 0
) -> QuotaUsage:
    """The answer for one window row, with ``added`` more held than the row says."""
    used, held = int(row["used"]), int(row["held"]) + added
    reset_at = (row["ends_at"] - EPOCH) // timedelta(milliseconds=1)
    remaining = max(0, limit - used - held)
    return QuotaUsage(policy, str(row["day"]), limit, used, held, remaining, reset_at, subject)


def _windows(
    lines: Sequence[QuotaLine], rows: Sequence[RowMapping], *, passed: bool
) -> tuple[QuotaUsage, ...]:
    """The windows of ``rows`` in the order of ``lines``. A passed reserve adds each cost."""
    by_key = {(str(r["policy"]), str(r["subject"])): r for r in rows}
    found = [(x, by_key[(x.policy, x.subject)]) for x in lines if (x.policy, x.subject) in by_key]
    return tuple(
        _window(x.policy, x.subject, int(r["lim"]), r, added=int(r["cost"]) if passed else 0)
        for x, r in found
    )


def _settle_sync(
    session: SyncSession, quotas: Quotas, rid: str, op: str, statements: list[Executable]
) -> bool:
    if _moved(_execute_sync(session, op, statements)):
        return True
    _known(rid, _execute_sync(session, op, _states(rid, quotas)))
    return False


async def _settle(
    session: AsyncRunner, quotas: Quotas, rid: str, op: str, statements: list[Executable]
) -> bool:
    if _moved(await _execute(session, op, statements)):
        return True
    _known(rid, await _execute(session, op, _states(rid, quotas)))
    return False


def refund_cost_sync(
    session: SyncSession, quotas: Quotas, rid: str, *, cost: int | None = None
) -> int:
    """``refund_sync`` that returns the most that went back to one window, 0 for nothing."""
    statements = build_refund(rid, cost=cost, at=quotas.now(), tables=quotas.tables)
    rows = _execute_sync(session, "refund", statements)
    if not _moved(rows):
        _known(rid, _execute_sync(session, "refund", _states(rid, quotas)))
        return 0
    return int(rows[0]["cost"])


async def refund_cost(
    session: AsyncRunner, quotas: Quotas, rid: str, *, cost: int | None = None
) -> int:
    """The async form of ``refund_cost_sync``."""
    statements = build_refund(rid, cost=cost, at=quotas.now(), tables=quotas.tables)
    rows = await _execute(session, "refund", statements)
    if not _moved(rows):
        _known(rid, await _execute(session, "refund", _states(rid, quotas)))
        return 0
    return int(rows[0]["cost"])


def _reserve(
    quotas: Quotas, items: Iterable[QuotaInput], owner: str
) -> tuple[str, datetime, list[QuotaLine], list[Executable]]:
    lines = quotas.plan(items)
    at = quotas.now()
    rid = str(uuid.uuid4())
    statements = build_reserve(lines, reservation_id=rid, owner=owner, at=at, tables=quotas.tables)
    return rid, at, lines, statements


def _answer(
    rid: str, at: datetime, lines: Sequence[QuotaLine], rows: Sequence[RowMapping]
) -> QuotaAnswer:
    n = len(lines)
    if rows and rows[0]["ok"] and rows[0]["added"] == n:
        return QuotaHeld(rid, windows=_windows(lines, rows, passed=True))
    refused = [r for r in rows if not r["fits"]]
    if not refused:
        raise LaunchwrightError(
            "ratelimit.quota.window",
            f"A quota reserve found {len(rows)} of {n} windows.",
            context={"reservation": rid},
        )
    last = max(refused, key=lambda r: r["ends_at"])
    wait_ms = int((last["ends_at"] - at).total_seconds() * 1000)
    windows = _windows(lines, rows, passed=False)
    return QuotaRefused(max(0, wait_ms), str(last["policy"]), windows=windows)


def _states(reservation_id: str, quotas: Quotas) -> list[Executable]:
    return [text(states_sql(quotas.tables)).bindparams(id=_id(reservation_id))]


def _moved(rows: Sequence[RowMapping]) -> bool:
    return bool(rows) and int(rows[0]["moved"]) > 0


def _known(reservation_id: str, states: Sequence[RowMapping]) -> None:
    if not states:
        raise LaunchwrightError(
            "ratelimit.quota.reservation.unknown",
            f'No quota reservation "{reservation_id}".',
            context={"reservation": reservation_id},
        )


def _execute_sync(
    session: SyncSession, op: str, statements: list[Executable]
) -> Sequence[RowMapping]:
    """Runs the statements in order. Only the last one returns rows."""
    *first, last = statements
    with _store_errors(op):
        for statement in first:
            session.execute(statement)
        return session.execute(last).mappings().all()


async def _execute(
    session: AsyncRunner, op: str, statements: list[Executable]
) -> Sequence[RowMapping]:
    *first, last = statements
    with _store_errors(op):
        for statement in first:
            await session.execute(statement)
        return (await session.execute(last)).mappings().all()


def _line(line: QuotaLine) -> dict[str, object]:
    return {
        "policy": line.policy,
        "subject": line.subject,
        "tz": line.tz,
        "cost": line.cost,
        "lim": line.limit,
        "hold": line.hold_seconds,
    }


def _id(reservation_id: str) -> str:
    try:
        return str(uuid.UUID(reservation_id))
    except ValueError as error:
        raise LaunchwrightError(
            "ratelimit.quota.reservation.unknown",
            f'No quota reservation "{reservation_id}": the id is no UUID.',
            context={"reservation": reservation_id},
        ) from error


@contextmanager
def _store_errors(op: str) -> Iterator[None]:
    # Never the driver message: its parameters hold the subjects of the lines.
    try:
        yield
    except SQLAlchemyError as error:
        raise LaunchwrightError(
            "ratelimit.quota.store",
            f"Quota {op} failed ({facts_text(error)}).",
            context={"op": op},
        ) from error

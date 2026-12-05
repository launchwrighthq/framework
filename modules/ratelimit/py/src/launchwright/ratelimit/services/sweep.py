"""The work of the ``ratelimit.sweep`` job: the SQL of ``jobs/sweep.job.mts`` and ``quota-sql.mts``.

Each batch runs in its own transaction, as each TS statement does.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.ratelimit.drivers.store.database import DatabaseStoreConfig, sweep_sql
from launchwright.ratelimit.provider import uses_database, uses_quotas
from launchwright.ratelimit.services.facts import facts_text
from launchwright.ratelimit.services.quota_plan import Quotas
from launchwright.ratelimit.services.quota_sql import (
    TABLE_EXISTS,
    expire_sql,
    prune_sql,
)
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

Rows = list[Mapping[str, Any]]
Stop = Callable[[], bool]


@dataclass(frozen=True)
class SweepCounts:
    """``deleted`` buckets, settled ``holds_expired`` and ``quota_rows_deleted``."""

    deleted: int = 0
    holds_expired: int = 0
    quota_rows_deleted: int = 0


async def sweep(engine: AsyncEngine, quotas: Quotas, *, stop: Stop | None = None) -> SweepCounts:
    """Deletes the expired buckets when a policy uses the ``database`` store, then settles and
    prunes the quota rows when ``ratelimit.quotas`` holds a quota. Takes no lock.

    A true ``stop()`` before a batch ends the work, as the abort signal of the TS job does.
    """
    rl = quotas.settings
    batch = rl.sweep.batch
    now = quotas.now()
    deleted = 0
    if uses_database(rl):
        deleted = await sweep_buckets(engine, bucket_table(rl.drivers), now, batch, stop)
    if not uses_quotas(rl):
        return SweepCounts(deleted)
    expired, pruned = await sweep_quotas(engine, quotas, now, batch, stop)
    return SweepCounts(deleted, expired, pruned)


def bucket_table(drivers: Mapping[str, Mapping[str, object]]) -> str:
    """The table of the ``database`` store: ``ratelimit.drivers.database.table``."""
    database = drivers.get("database", {})
    return DatabaseStoreConfig.model_validate({"url": "-", **database}).table


async def sweep_buckets(
    engine: AsyncEngine, table: str, now: datetime, batch: int, stop: Stop | None = None
) -> int:
    """Deletes the buckets whose ``expires_at`` is ``now`` or earlier, ``batch`` per statement."""
    return await _drain(engine, sweep_sql(table), {"at": now, "batch": batch}, len, stop)


async def sweep_quotas(
    engine: AsyncEngine, quotas: Quotas, now: datetime, batch: int, stop: Stop | None = None
) -> tuple[int, int]:
    """Settles the due holds, then deletes the rows older than ``sweep.quota_days``.

    Gives the settled holds and the deleted rows.
    """
    t = quotas.tables
    rows = await _rows(engine, TABLE_EXISTS, {"name": t.effects})
    expire = expire_sql(t, effects=bool(rows and rows[0]["present"]))
    expired = await _drain(engine, expire, {"at": now, "batch": batch}, _n, stop)
    before = now - timedelta(days=quotas.settings.sweep.quota_days)
    pruned = await _drain(engine, prune_sql(t), {"before": before, "batch": batch}, _n, stop)
    return expired, pruned


def _n(rows: Rows) -> int:
    return int(rows[0]["n"]) if rows else 0


async def _drain(
    engine: AsyncEngine,
    sql: str,
    params: dict[str, Any],
    count: Callable[[Rows], int],
    stop: Stop | None,
) -> int:
    """Runs ``sql`` until a run counts fewer than ``params["batch"]`` rows or ``stop()`` is
    true. Gives the sum."""
    total = 0
    while stop is None or not stop():
        n = count(await _rows(engine, sql, params))
        total += n
        if n < params["batch"]:
            break
    return total


async def _rows(engine: AsyncEngine, sql: str, params: dict[str, Any]) -> Rows:
    try:
        async with engine.begin() as conn:
            result = await conn.execute(text(sql), params)
            return [dict(r) for r in result.mappings().all()]
    except SQLAlchemyError as error:
        raise LaunchwrightError(
            "ratelimit.sweep",
            f"The ratelimit sweep failed ({facts_text(error)}).",
            context={"op": "sweep"},
        ) from error

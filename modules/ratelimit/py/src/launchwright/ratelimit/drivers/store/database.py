"""The ``database`` rate store: table ``ratelimit_buckets``, one atomic upsert per take.

The SQL is the SQL of ``takeSql`` in ``database.mts``, with named parameters.
"""

from __future__ import annotations

import copy
import re
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

from launchwright.db import create_engine
from launchwright.kernel import BaseDriver, LaunchwrightError
from launchwright.ratelimit.drivers.store.contract import (
    FIXED_WINDOW,
    RATE_STORE_SPEC_VERSION,
    SHARED,
    SLIDING_WINDOW,
    TOKEN_BUCKET,
    TRANSACTION,
)
from launchwright.ratelimit.services.algorithm import (
    BucketState,
    Step,
    StepResult,
    keep_ms,
    refill_per_ms,
    window_start,
)
from launchwright.ratelimit.services.facts import facts_text
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

TABLE_NAME = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


class DatabaseStoreConfig(BaseModel):
    """Config of the ``database`` store: ``ratelimit.drivers.database``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    url: str = Field(min_length=1)
    """The Postgres URL. The provider fills it from ``db.url`` when it is absent."""
    table: str = Field(default="ratelimit_buckets", pattern=TABLE_NAME.pattern)
    """The physical table name, from the table map ``db.tables.ratelimit.buckets``."""


def _at(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, tz=UTC)


def take_sql(s: Step, table: str, key: str, now: int) -> tuple[str, dict[str, Any]]:
    """The upsert of one step and its parameters. Every SET expression reads the old row ``b``."""
    f8 = "double precision"
    params: dict[str, Any] = {
        "key": key,
        "lim": float(s.limit),
        "cost": float(s.cost),
        "exp": _at(now + keep_ms(s, now)),
    }
    lim = f"CAST(:lim AS {f8})"
    cost = f"CAST(:cost AS {f8})"
    exp = "CAST(:exp AS timestamptz)"
    if s.algorithm == "token-bucket":
        params |= {"cap": float(s.capacity), "now": now, "rate": refill_per_ms(s)}
        cap = f"CAST(:cap AS {f8})"
        now_sql = "CAST(:now AS int8)"
        tok = f"least({cap}, b.count + greatest(0, {now_sql} - b.start) * CAST(:rate AS {f8}))"
        sql = (
            f"insert into {table} as b (key, count, prev, start, allowed, expires_at) "
            f"values (:key, case when {cap} >= {cost} then {cap} - {cost} else {cap} end, 0, "
            f"{now_sql}, {cap} >= {cost}, {exp}) "
            f"on conflict (key) do update set "
            f"count = case when {tok} >= {cost} then {tok} - {cost} else {tok} end, "
            f"prev = 0, start = {now_sql}, allowed = {tok} >= {cost}, expires_at = {exp} "
            f"returning count, prev, start, allowed"
        )
        return sql, params
    ws = window_start(now, s.window_ms)
    params |= {"ws": ws, "before": ws - s.window_ms, "fade": float(s.window_ms - (now - ws))}
    params["w"] = float(s.window_ms)
    ws_sql = "CAST(:ws AS int8)"
    cur = f"(case when b.start = {ws_sql} then b.count else 0 end)"
    if s.algorithm == "sliding-window":
        prv = (
            f"(case when b.start = {ws_sql} then b.prev "
            f"when b.start = CAST(:before AS int8) then b.count else CAST(0 AS {f8}) end)"
        )
        used = f"({prv} * CAST(:fade AS {f8}) / CAST(:w AS {f8}) + {cur})"
    else:
        prv = f"CAST(0 AS {f8})"
        used = cur
    sql = (
        f"insert into {table} as b (key, count, prev, start, allowed, expires_at) "
        f"values (:key, case when {cost} <= {lim} then {cost} else 0 end, 0, {ws_sql}, "
        f"{cost} <= {lim}, {exp}) "
        f"on conflict (key) do update set "
        f"count = case when {used} + {cost} <= {lim} then {cur} + {cost} else {cur} end, "
        f"prev = {prv}, start = {ws_sql}, allowed = {used} + {cost} <= {lim}, expires_at = {exp} "
        f"returning count, prev, start, allowed"
    )
    return sql, params


def sweep_sql(table: str) -> str:
    """Deletes at most ``:batch`` rows whose ``expires_at`` is ``:at`` or earlier."""
    return (
        f"delete from {table} where key in (select key from {table} "
        "where expires_at <= CAST(:at AS timestamptz) limit :batch) returning key"
    )


def create_table_sql(table: str) -> str:
    """The DDL of the table, for tests and for a project without the TS migrations."""
    return (
        f"create table if not exists {table} (key text primary key not null, "
        f"count double precision not null, prev double precision not null default 0, "
        f"start bigint not null, allowed boolean not null, expires_at timestamptz not null)"
    )


class DatabaseRateStoreDriver(BaseDriver):
    """Buckets in ``ratelimit_buckets`` through an async SQLAlchemy engine on psycopg."""

    def __init__(self, config: Mapping[str, Any], engine: AsyncEngine | None = None) -> None:
        super().__init__(
            "database",
            RATE_STORE_SPEC_VERSION,
            [FIXED_WINDOW, SLIDING_WINDOW, TOKEN_BUCKET, SHARED, TRANSACTION],
        )
        cfg = DatabaseStoreConfig.model_validate(dict(config))
        self.table = cfg.table
        self._own = engine is None
        self.engine = engine or create_engine(cfg.url)
        self._conn: AsyncConnection | None = None

    def in_transaction(self, conn: AsyncConnection) -> DatabaseRateStoreDriver:
        """The store on the connection ``conn`` of a caller. It never commits or rolls back, so
        a take commits or rolls back with the transaction of the caller."""
        bound = copy.copy(self)
        bound._own = False
        bound._conn = conn
        return bound

    async def take(self, key: str, s: Step, now: int) -> StepResult:
        sql, params = take_sql(s, self.table, key, now)
        row = await self._one("take", sql, params)
        if row is None:
            raise LaunchwrightError("ratelimit.store.database", "The upsert returned no row.")
        return StepResult(bool(row["allowed"]), _state(row))

    async def peek(self, key: str, s: Step, now: int) -> BucketState | None:
        row = await self._one(
            "peek",
            f"select count, prev, start from {self.table} "
            "where key = :key and expires_at > CAST(:now AS timestamptz)",
            {"key": key, "now": _at(now)},
        )
        return None if row is None else _state(row)

    async def reset(self, key: str) -> None:
        await self._one("reset", f"delete from {self.table} where key = :key", {"key": key})

    async def close(self) -> None:
        if self._own:
            await self.engine.dispose()

    async def _one(self, op: str, sql: str, params: dict[str, Any]) -> Mapping[str, Any] | None:
        try:
            if self._conn is not None:
                return await _first(self._conn, sql, params)
            async with self.engine.begin() as conn:
                return await _first(conn, sql, params)
        except SQLAlchemyError as error:
            raise LaunchwrightError(
                "ratelimit.store.database",
                f"Database rate store {op} failed ({facts_text(error)}).",
                context={"op": op},
            ) from error


async def _first(
    conn: AsyncConnection, sql: str, params: dict[str, Any]
) -> Mapping[str, Any] | None:
    result = await conn.execute(text(sql), params)
    row = result.mappings().first() if result.returns_rows else None
    return None if row is None else dict(row)


def _state(row: Mapping[str, Any]) -> BucketState:
    return BucketState(float(row["count"]), float(row["prev"]), int(row["start"]))

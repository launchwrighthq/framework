"""The ``database`` cache driver on table ``cache_entries``, psycopg 3 async.

The TS ``database`` driver reads and writes the same rows. The database clock decides expiry.
An expired row is a miss until ``sweep_expired`` (job ``cache.sweep`` in TS) deletes it.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from typing import Any, ClassVar

import psycopg
from launchwright.cache.drivers.cache.contract import CACHE_SPEC_VERSION, SHARED, STORE
from launchwright.cache.services.codec import check_by, check_ttl, decode, encode
from launchwright.kernel import BaseDriver, LaunchwrightError, SectionModel, libpq_url
from psycopg import errors, sql
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

type Connect = Callable[[], Awaitable[psycopg.AsyncConnection[Any]]]

_EXPIRED = "{t}.expires_at is not null and {t}.expires_at <= now()"


class DatabaseConfig(SectionModel):
    """Config of the ``database`` driver: ``cache.drivers.database``. Keys take snake or camel case.

    ``url`` is the Postgres URL. ``CacheProvider`` takes ``db.url`` when it is absent, and the
    table map name of ``cache.entries`` from ``db.tables``.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    ts_keys: ClassVar[frozenset[str]] = frozenset({"sweepCron"})

    url: str = Field(min_length=1)
    table: str = Field(default="cache_entries", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    tenant: str = ""
    """The tenant column of every row this driver writes. The empty string is the shared space."""
    sweep_batch: int = Field(default=1_000, gt=0)
    """The most rows that one delete statement of ``sweep_expired`` removes."""


def _like_prefix(prefix: str) -> str:
    """Escape the LIKE wildcards ``%`` and ``_`` and the escape character, then add ``%``."""
    return prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


class DatabaseCacheDriver(BaseDriver):
    """A cache in a Postgres table. Every process on the database shares the values.

    Each call opens one connection. Pass ``connect`` (for example a pool) to reuse connections.
    ``incr`` is one atomic ``INSERT ... ON CONFLICT DO UPDATE``.
    """

    def __init__(
        self, config: DatabaseConfig | Mapping[str, Any], connect: Connect | None = None
    ) -> None:
        super().__init__("database", CACHE_SPEC_VERSION, [STORE, SHARED])
        self.config = (
            config if isinstance(config, DatabaseConfig) else DatabaseConfig.model_validate(config)
        )
        self._connect = connect
        self._table = sql.Identifier(self.config.table)

    @asynccontextmanager
    async def _conn(self) -> AsyncIterator[psycopg.AsyncConnection[Any]]:
        if self._connect is not None:
            conn = await self._connect()
        else:
            conn = await psycopg.AsyncConnection.connect(
                libpq_url(self.config.url), autocommit=True
            )
        async with conn:
            yield conn

    def _q(self, text: str) -> sql.Composed:
        return sql.SQL(text).format(t=self._table)

    async def get(self, key: str, default: Any = None) -> Any:
        async with self._conn() as conn:
            cur = await conn.execute(
                self._q(
                    "select value::text from {t} where tenant = %s and key = %s"
                    " and (expires_at is null or expires_at > now())"
                ),
                (self.config.tenant, key),
            )
            row = await cur.fetchone()
        return default if row is None else decode(row[0])

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        check_ttl(ttl_ms)
        text = encode(value)
        async with self._conn() as conn:
            await conn.execute(
                self._q(
                    "insert into {t} (tenant, key, value, expires_at)"
                    " values (%s, %s, %s::jsonb, now() + %s::bigint * interval '1 millisecond')"
                    " on conflict (tenant, key) do update"
                    " set value = excluded.value, expires_at = excluded.expires_at"
                ),
                (self.config.tenant, key, text, ttl_ms),
            )

    async def delete(self, key: str) -> None:
        async with self._conn() as conn:
            await conn.execute(
                self._q("delete from {t} where tenant = %s and key = %s"),
                (self.config.tenant, key),
            )

    async def delete_prefix(self, prefix: str) -> None:
        async with self._conn() as conn:
            await conn.execute(
                self._q("delete from {t} where tenant = %s and key like %s escape '\\'"),
                (self.config.tenant, _like_prefix(prefix)),
            )

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        check_by(by)
        check_ttl(ttl_ms)
        statement = self._q(
            "insert into {t} (tenant, key, value, expires_at)"
            " values (%(tenant)s, %(key)s, to_jsonb(%(by)s::bigint),"
            " now() + %(ttl)s::bigint * interval '1 millisecond')"
            " on conflict (tenant, key) do update set"
            f" value = case when {_EXPIRED} then excluded.value"
            " else to_jsonb(({t}.value #>> '{{}}')::bigint + %(by)s::bigint) end,"
            f" expires_at = case when {_EXPIRED} then excluded.expires_at"
            " else coalesce({t}.expires_at, excluded.expires_at) end"
            " returning value #>> '{{}}'"
        )
        params = {"tenant": self.config.tenant, "key": key, "by": by, "ttl": ttl_ms}
        try:
            async with self._conn() as conn:
                cur = await conn.execute(statement, params)
                row = await cur.fetchone()
        except (errors.InvalidTextRepresentation, errors.NumericValueOutOfRange) as error:
            raise LaunchwrightError(
                "cache.command", "incr found a value that is not an integer"
            ) from error
        if row is None:
            raise LaunchwrightError("cache.command", "incr returned no row")
        return int(row[0])

    async def sweep(self) -> int:
        """Delete the expired rows of every tenant. See ``sweep_expired``."""
        async with self._conn() as conn:
            return await sweep_expired(conn, self.config.table, self.config.sweep_batch)

    async def close(self) -> None:
        """Nothing to release: each call closes its own connection."""


async def sweep_expired(
    conn: psycopg.AsyncConnection[Any], table: str = "cache_entries", batch: int = 1_000
) -> int:
    """Delete the expired rows of ``table`` for every tenant, ``batch`` rows per statement.

    Repeat until a batch is not full. Return the number of deleted rows. The connection must be
    in autocommit mode, so each batch commits on its own.
    """
    statement = sql.SQL(
        "with gone as (delete from {t} where ctid in"
        " (select ctid from {t} where expires_at <= now() limit %s) returning 1)"
        " select count(*) from gone"
    ).format(t=sql.Identifier(table))
    deleted = 0
    while True:
        cur = await conn.execute(statement, (batch,))
        row = await cur.fetchone()
        n = int(row[0]) if row is not None else 0
        deleted += n
        if n < batch:
            return deleted

"""``bind_queue``: a postgres queue driver and effect store on the connection of a test.

Each statement runs on the caller's SQLAlchemy connection in a savepoint, so a test in the
rolled-back ``sync_db`` transaction can enqueue, claim and run a job. Nothing commits.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterable, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from typing import Any, cast

import psycopg
import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from psycopg import sql
from sqlalchemy import orm
from sqlalchemy.exc import DBAPIError

from ..drivers.queue.postgres import Connect, PostgresConfig, PostgresQueueDriver
from ..services.effect_store import PostgresEffectStore
from ..services.job import JobDef
from ..services.sync_worker import SyncWorker, SyncWorkerOptions

type Query = sql.Composable | str | bytes
type Params = Mapping[str, Any] | Sequence[Any] | None


@dataclass(frozen=True)
class _Column:
    name: str


class _Cursor:
    """The rows of one statement, read when it ran."""

    def __init__(self, names: list[str] | None, rows: list[dict[str, Any]]) -> None:
        self.description = None if names is None else [_Column(n) for n in names]
        self._rows = rows

    async def fetchall(self) -> list[dict[str, Any]]:
        return self._rows

    async def fetchone(self) -> dict[str, Any] | None:
        return self._rows[0] if self._rows else None


class _BoundConnection:
    """The members of ``psycopg.AsyncConnection`` that the driver and the effect store call,
    over one SQLAlchemy connection. It never commits and never closes the connection."""

    def __init__(self, conn: sa.Connection, raw: psycopg.Connection[Any]) -> None:
        self._conn = conn
        self._raw = raw

    async def __aenter__(self) -> _BoundConnection:
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None

    @asynccontextmanager
    async def transaction(self) -> AsyncIterator[None]:
        with self._conn.begin_nested():
            yield

    async def execute(self, query: Query, params: Params = None) -> _Cursor:
        text = self._render(query)
        try:
            with self._conn.begin_nested():
                if params is None:
                    # No parameters: psycopg then reads a `%` as text, as the driver expects.
                    options = {"no_parameters": True}
                    result = self._conn.exec_driver_sql(text, execution_options=options)
                else:
                    bound = dict(params) if isinstance(params, Mapping) else tuple(params)
                    result = self._conn.exec_driver_sql(text, bound)
                if not result.returns_rows:
                    return _Cursor(None, [])
                return _Cursor(list(result.keys()), [dict(r) for r in result.mappings()])
        except DBAPIError as error:
            if isinstance(error.orig, psycopg.Error):
                raise error.orig from error
            raise

    def _render(self, query: Query) -> str:
        if isinstance(query, bytes):
            return query.decode()
        if isinstance(query, str):
            return query
        return query.as_string(self._raw)


class _BoundDriver(PostgresQueueDriver):
    shares_connection = True


@dataclass(frozen=True)
class BoundQueue:
    """A queue on one test connection. Run jobs with ``sync_worker(...).run_once()``."""

    driver: PostgresQueueDriver
    effects: PostgresEffectStore

    def sync_worker(self, jobs: Iterable[JobDef], **options: Any) -> SyncWorker:
        """A ``SyncWorker`` on ``driver`` with ``heartbeat_ms=None`` and the ``SyncWorkerOptions``
        fields of ``options``."""
        chosen = replace(SyncWorkerOptions(heartbeat_ms=None), **options)
        return SyncWorker(self.driver, jobs, chosen)


def _psycopg(conn: sa.Connection) -> psycopg.Connection[Any]:
    raw = conn.connection.driver_connection
    if not isinstance(raw, psycopg.Connection):
        raise LaunchwrightError(
            "queue.testing.bind",
            f"bind_queue needs a psycopg 3 connection, not {type(raw).__name__}; use a"
            " postgresql+psycopg URL",
            context={"driver": type(raw).__name__},
        )
    return raw


def bind_queue(
    conn: sa.Connection | orm.Session,
    *,
    config: PostgresConfig | Mapping[str, Any] | None = None,
) -> BoundQueue:
    """A postgres driver and effect store that run each statement on ``conn``, or on the
    connection of a session, in a savepoint. ``config`` gives the table names; its ``url``
    comes from the engine of ``conn``. Raise ``queue.testing.bind`` without psycopg 3."""
    target = conn.connection() if isinstance(conn, orm.Session) else conn
    adapter = _BoundConnection(target, _psycopg(target))
    url = target.engine.url.render_as_string(hide_password=False)
    given = config.model_dump(by_alias=True) if isinstance(config, PostgresConfig) else config
    settings = PostgresConfig.model_validate({**(given or {}), "url": url})

    async def connect() -> _BoundConnection:
        return adapter

    # The adapter has every member of an AsyncConnection that the driver and the store call.
    bound = cast(Connect, connect)
    driver = _BoundDriver(settings, bound)
    return BoundQueue(driver, PostgresEffectStore(settings, bound))

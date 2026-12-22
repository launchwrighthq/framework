"""Load sources: the queued and running jobs per job kind, for ``reconcile``."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import replace
from typing import Any, Protocol

import psycopg
from launchwright.kernel import Clock, Driver, LaunchwrightError, SystemClock, libpq_url
from psycopg import sql

from ...services.affinity import GROUP_PREFIX, affinity_group
from .reconcile import ServiceLoad

log = logging.getLogger("launchwright.gpu.placement")

type Connect = Callable[[], Awaitable[psycopg.AsyncConnection[Any]]]


class LoadSource(Protocol):
    """The load source of placement. ``GpuModuleProvider`` provides ``queue_loads``; a project
    provider after it in the provider list provides its own ``LoadSource`` to replace it."""

    async def loads(self, kinds: Sequence[str]) -> dict[str, ServiceLoad]: ...


class StaticLoads:
    """Fixed loads, for tests and for ``lw-fleet up --idle``."""

    def __init__(self, loads: Mapping[str, ServiceLoad] | None = None) -> None:
        self.values = dict(loads or {})

    async def loads(self, kinds: Sequence[str]) -> dict[str, ServiceLoad]:
        return {k: v for k, v in self.values.items() if k in kinds}


class PostgresLoads:
    """Counts of the job table that ``launchwright.queue`` shares (``queue_jobs`` by default).

    A job that carries a group counts in ``ServiceLoad.groups``. A ``failed`` job with ``run_at``
    in the past counts as queued: the next claim takes it.
    ``url`` may have the SQLAlchemy form, such as ``postgresql+psycopg://``. Pass ``connect``
    (for example a pool) to reuse connections; without it each count opens one connection.
    """

    def __init__(
        self,
        url: str,
        table: str = "queue_jobs",
        clock: Clock | None = None,
        *,
        connect: Connect | None = None,
    ) -> None:
        self.url = url
        self.table = table
        self.clock: Clock = clock or SystemClock()
        self._connect = connect

    async def _open(self) -> psycopg.AsyncConnection[Any]:
        if self._connect is not None:
            return await self._connect()
        return await psycopg.AsyncConnection.connect(libpq_url(self.url))

    async def loads(self, kinds: Sequence[str]) -> dict[str, ServiceLoad]:
        if not kinds:
            return {}
        query = sql.SQL(
            "SELECT kind, CASE WHEN starts_with(affinity, %s) THEN affinity END AS grouped,"
            " count(*) FILTER (WHERE state IN ('queued', 'failed') AND run_at <= now()) AS queued,"
            " count(*) FILTER (WHERE state = 'running') AS running,"
            " min(run_at) FILTER (WHERE state IN ('queued', 'failed') AND run_at <= now())"
            " AS oldest"
            " FROM {} WHERE kind = ANY(%s) AND state IN ('queued', 'failed', 'running')"
            " GROUP BY kind, grouped"
        ).format(sql.Identifier(self.table))
        try:
            async with await self._open() as conn:
                rows = await (await conn.execute(query, (GROUP_PREFIX, list(kinds)))).fetchall()
        except psycopg.Error as error:
            raise LaunchwrightError(
                "gpu.loads.query",
                "cannot count the jobs of the GPU services",
                context={"table": self.table},
            ) from error
        now = self.clock.now()
        found: dict[str, dict[str | None, ServiceLoad]] = {}
        for kind, grouped, queued, running, oldest in rows:
            waited = None if oldest is None else max(0.0, (now - oldest).total_seconds())
            load = ServiceLoad(int(queued), int(running), waited)
            found.setdefault(str(kind), {})[affinity_group(grouped)] = load
        return {
            kind: replace(
                by_group.pop(None, ServiceLoad()),
                groups={name: load for name, load in by_group.items() if name is not None},
            )
            for kind, by_group in found.items()
        }


def queue_loads(driver: Driver, clock: Clock | None = None) -> LoadSource:
    """The loads of the job table that the default queue driver names with ``job_table()``. A
    driver with no job table in Postgres gives ``StaticLoads()`` and the warning
    ``gpu.loads.static``, so a project sees why placement rents nothing."""
    job_table = getattr(driver, "job_table", None)
    table = job_table() if callable(job_table) else None
    if table is not None:
        return PostgresLoads(table.url, table.table, clock)
    log.warning(
        "gpu.loads.static: the default queue driver '%s' keeps no job table in Postgres, so"
        " placement sees no queued call",
        driver.name,
        extra={"driver": driver.name},
    )
    return StaticLoads()

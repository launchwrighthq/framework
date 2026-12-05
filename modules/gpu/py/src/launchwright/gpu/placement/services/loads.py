"""Load sources: the queued and running jobs per job kind, for ``reconcile``."""

from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from typing import Any, Protocol

import psycopg
from launchwright.kernel import Clock, LaunchwrightError, SystemClock, libpq_url
from psycopg import sql

from .reconcile import ServiceLoad

log = logging.getLogger("launchwright.gpu.placement")


class LoadSource(Protocol):
    async def loads(self, kinds: Sequence[str]) -> dict[str, ServiceLoad]: ...


class StaticLoads:
    """Fixed loads, for tests and for ``lw-fleet up --idle``."""

    def __init__(self, loads: Mapping[str, ServiceLoad] | None = None) -> None:
        self.values = dict(loads or {})

    async def loads(self, kinds: Sequence[str]) -> dict[str, ServiceLoad]:
        return {k: v for k, v in self.values.items() if k in kinds}


class PostgresLoads:
    """Counts of the job table that ``launchwright.queue`` shares (``queue_jobs`` by default).

    A ``failed`` job with ``run_at`` in the past counts as queued: the next claim takes it.
    ``url`` may have the SQLAlchemy form, such as ``postgresql+psycopg://``.
    """

    def __init__(self, url: str, table: str = "queue_jobs", clock: Clock | None = None) -> None:
        self.url = url
        self.table = table
        self.clock: Clock = clock or SystemClock()

    async def loads(self, kinds: Sequence[str]) -> dict[str, ServiceLoad]:
        if not kinds:
            return {}
        query = sql.SQL(
            "SELECT kind,"
            " count(*) FILTER (WHERE state IN ('queued', 'failed') AND run_at <= now()) AS queued,"
            " count(*) FILTER (WHERE state = 'running') AS running,"
            " min(run_at) FILTER (WHERE state IN ('queued', 'failed') AND run_at <= now())"
            " AS oldest"
            " FROM {} WHERE kind = ANY(%s) AND state IN ('queued', 'failed', 'running')"
            " GROUP BY kind"
        ).format(sql.Identifier(self.table))
        try:
            async with await psycopg.AsyncConnection.connect(libpq_url(self.url)) as conn:
                rows = await (await conn.execute(query, (list(kinds),))).fetchall()
        except psycopg.Error as error:
            raise LaunchwrightError(
                "gpu.loads.query",
                "cannot count the jobs of the GPU services",
                context={"table": self.table},
            ) from error
        now = self.clock.now()
        return {
            str(kind): ServiceLoad(
                int(queued),
                int(running),
                None if oldest is None else max(0.0, (now - oldest).total_seconds()),
            )
            for kind, queued, running, oldest in rows
        }


#: The URL key of the job table of each queue driver that keeps its jobs in Postgres.
JOB_TABLE_URL = {"postgres": ("url",), "rabbitmq": ("dbUrl", "db_url")}


def queue_loads(
    default: str, drivers: Mapping[str, Mapping[str, Any]], clock: Clock | None = None
) -> LoadSource:
    """The loads of the job table of the default queue driver, from the ``queue`` section that
    ``queue_settings`` filled. A driver with no job table in Postgres gives ``StaticLoads()`` and
    the warning ``gpu.loads.static``, so a project sees why placement rents nothing."""
    config = drivers.get(default, {})
    chosen = config.get("driver")
    driver = chosen if isinstance(chosen, str) else default
    url = next((config[k] for k in JOB_TABLE_URL.get(driver, ()) if config.get(k)), None)
    if isinstance(url, str):
        return PostgresLoads(url, str(config.get("table") or "queue_jobs"), clock)
    log.warning(
        "gpu.loads.static: the default queue driver '%s' keeps no job table in Postgres, so"
        " placement sees no queued call",
        driver,
        extra={"driver": driver},
    )
    return StaticLoads()

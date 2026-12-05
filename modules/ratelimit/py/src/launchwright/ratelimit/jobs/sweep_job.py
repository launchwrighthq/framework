"""The ``ratelimit.sweep`` job of TS ``jobs/sweep.job.mts`` for a Python worker.

It needs ``launchwright-queue``, so the package does not import this file. The leader lock and
the schedule slot are the TS ones, so TS and Python run one sweep.
"""

from __future__ import annotations

import logging
from typing import Any, Protocol

from launchwright.kernel import BootError, LaunchwrightError
from launchwright.queue import JobContext, JobDef, LeaderLock, SyncJobContext
from launchwright.ratelimit.provider import uses_database, uses_quotas
from launchwright.ratelimit.services.quota_plan import Quotas
from launchwright.ratelimit.services.sweep import Stop, SweepCounts, sweep
from sqlalchemy.ext.asyncio import AsyncEngine

SWEEP = "ratelimit.sweep"
"""The job kind, the schedule name and the name of the leader lock."""


class Schedules(Protocol):
    """The ``add`` of the ``queue`` ``Scheduler``."""

    def add(self, name: str, cron: str, kind: str) -> None: ...


def sweep_job(engine: AsyncEngine, quotas: Quotas, *, url: str, sync: bool = False) -> JobDef:
    """The job ``ratelimit.sweep``. ``url`` is the Postgres URL of the leader lock. ``sync=True``
    gives the ``def`` form for the ``SyncWorker``: it runs on ``ctx.runner``, so give it an
    ``engine`` that no other event loop uses."""

    async def handle(_payload: Any, ctx: JobContext) -> None:
        await run_sweep(engine, quotas, LeaderLock(SWEEP, url), ctx.log, stop=lambda: _stop(ctx))

    def handle_sync(_payload: Any, ctx: SyncJobContext) -> None:
        lock = LeaderLock(SWEEP, url)
        ctx.runner.run(run_sweep(engine, quotas, lock, ctx.log, stop=lambda: _stop(ctx)))

    return JobDef(SWEEP, handle_sync if sync else handle, max_attempts=3)


def _stop(ctx: JobContext | SyncJobContext) -> bool:
    return ctx.lease_lost.is_set() or ctx.cancel_requested


async def run_sweep(
    engine: AsyncEngine,
    quotas: Quotas,
    lock: LeaderLock,
    log: logging.Logger,
    *,
    stop: Stop | None = None,
) -> SweepCounts | None:
    """One sweep under ``lock``. Logs ``ratelimit.sweep.done`` with the counts, or
    ``ratelimit.sweep.skipped`` and gives None when another process holds the lock. The job
    stops between batches after a lost lease or a cancel request."""
    if not await lock.acquire():
        log.info("ratelimit.sweep.skipped reason=another process holds the leader lock")
        return None
    try:
        counts = await sweep(engine, quotas, stop=stop)
    finally:
        await lock.release()
    log.info(
        "ratelimit.sweep.done deleted=%d holdsExpired=%d quotaRowsDeleted=%d",
        counts.deleted,
        counts.holds_expired,
        counts.quota_rows_deleted,
    )
    return counts


def schedule_sweep(scheduler: Schedules, quotas: Quotas) -> bool:
    """Adds schedule ``ratelimit.sweep`` on ``sweep.cron`` when ``sweep.enabled`` and a policy uses
    the ``database`` store or a quota exists. Gives True when it adds the schedule. A bad cron
    raises the ``BootError`` of TS, ``ratelimit.boot`` with key ``ratelimit.sweep.cron``."""
    rl = quotas.settings
    if not rl.sweep.enabled or not (uses_database(rl) or uses_quotas(rl)):
        return False
    try:
        scheduler.add(SWEEP, rl.sweep.cron, SWEEP)
    except LaunchwrightError as error:
        if error.code != "queue.schedule.cron":
            raise
        raise BootError(
            "ratelimit.boot",
            f'key "ratelimit.sweep.cron" is not a valid cron ("{rl.sweep.cron}")',
            module="ratelimit",
            key="ratelimit.sweep.cron",
        ) from error
    return True

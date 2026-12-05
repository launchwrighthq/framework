"""The ``queue.retention`` job and its schedule. TS twin: ``jobs/retention.job.mts``.

Both sides run the same deletes under schedule ``queue.retention`` of table ``queue_schedules``
and leader lock ``queue.scheduler``. A TS and a Python process may both register it: each slot
runs once.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from launchwright.kernel import Clock, SystemClock

from ..drivers.queue.contract import InboundPruningDriver, PruningDriver, QueueDriver
from ..settings import QueueSettings, RetentionSettings
from .effect_store import effect_store
from .job import JobDef
from .outbox import Outbox
from .schedule import Scheduler

if TYPE_CHECKING:
    from .context import JobContext, SyncJobContext
    from .manager import QueueManager

RETENTION = "queue.retention"
"""The schedule name and the job kind, the same as in TS."""


@dataclass(frozen=True)
class Pruned:
    """The deleted rows of one run, by kind."""

    jobs: int
    effects: int
    events: int
    inbound: int


async def run_retention(
    driver: QueueDriver,
    outbox: Outbox,
    settings: RetentionSettings,
    clock: Clock | None = None,
) -> Pruned:
    """Delete the old rows in the order of TS: the settled effects of ended jobs, the ended jobs,
    the delivered and dead outbox rows, then the inbound ids. Each step runs when the driver has
    its member: ``effects`` (``LedgerDriver``), ``prune`` (``PruningDriver``) and
    ``prune_inbound`` (``InboundPruningDriver``)."""
    now = (clock or SystemClock()).now()
    store = effect_store(driver)
    effects = 0
    if store is not None:
        effects = await store.prune(now - timedelta(days=settings.effects_days), settings.chunk)
    jobs = 0
    if isinstance(driver, PruningDriver):
        jobs = await driver.prune(now - _ms(settings.jobs_ms), settings.chunk)
    events = await outbox.prune(now - _ms(settings.outbox_ms), settings.chunk)
    inbound = 0
    if isinstance(driver, InboundPruningDriver):
        inbound = await driver.prune_inbound(now - _ms(settings.inbound_ms), settings.chunk)
    return Pruned(jobs, effects, events, inbound)


def _ms(value: int) -> timedelta:
    return timedelta(milliseconds=value)


def retention_job(
    manager: QueueManager, outbox: Outbox, *, sync: bool = False, clock: Clock | None = None
) -> JobDef:
    """The ``queue.retention`` job on the default driver of ``manager``, with the ages of
    settings ``retention``. ``sync=True`` gives the ``def`` form for the ``SyncWorker``."""

    async def prune(log: logging.Logger) -> None:
        p = await run_retention(manager.driver(), outbox, manager.settings.retention, clock)
        log.info(
            "queue.retention.pruned jobs=%s effects=%s events=%s inbound=%s",
            p.jobs,
            p.effects,
            p.events,
            p.inbound,
        )

    async def handle(_payload: Any, ctx: JobContext) -> None:
        await prune(ctx.log)

    def handle_sync(_payload: Any, ctx: SyncJobContext) -> None:
        ctx.runner.run(prune(ctx.log))

    return JobDef(RETENTION, handle_sync if sync else handle, max_attempts=3)


def schedule_retention(scheduler: Scheduler, settings: QueueSettings) -> bool:
    """Add schedule ``queue.retention`` on ``retention.cron`` when ``retention.enabled``.
    Return True when it was added."""
    if not settings.retention.enabled:
        return False
    scheduler.add(RETENTION, settings.retention.cron, RETENTION)
    return True

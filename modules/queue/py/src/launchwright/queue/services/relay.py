"""The ``queue.outbox_relay`` job and its schedule. TS twin: ``jobs/relay.job.mts``.

The job drains the outbox under leader lock ``queue.outbox``, so a second relay at the same time
returns at once. Both sides register schedule ``queue.outbox_relay`` in table ``queue_schedules``,
so each slot runs once.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from ..settings import QueueSettings
from .job import JobDef
from .leader import ConnectOne, LeaderLock
from .outbox import Outbox
from .schedule import Scheduler

if TYPE_CHECKING:
    from .context import JobContext, SyncJobContext

OUTBOX_RELAY = "queue.outbox_relay"
"""The schedule name and the job kind, the same as in TS."""
OUTBOX_LOCK = "queue.outbox"
"""The leader lock that one relay holds while it drains the outbox."""
MAX_BATCHES = 50
"""The most batches of one run, so a busy outbox does not hold the lock for ever."""


async def run_relay(
    outbox: Outbox,
    *,
    connect: ConnectOne | None = None,
    stopped: Callable[[], bool] | None = None,
    max_batches: int = MAX_BATCHES,
) -> int:
    """Deliver batches under leader lock ``queue.outbox`` until a batch is empty, at most
    ``max_batches`` (config ``queue.outbox.relayMaxBatches``). ``stopped`` (a function) ends the run
    early when it returns True. Return the rows taken, or 0 when another relay holds the lock."""
    lock = LeaderLock(OUTBOX_LOCK, outbox.url, connect=connect)
    if not await lock.acquire():
        return 0
    taken = 0
    try:
        for _ in range(max_batches):
            if stopped is not None and stopped():
                break
            rows = await outbox.relay()
            taken += rows
            if rows == 0:
                break
    finally:
        await lock.release()
    return taken


def relay_job(
    outbox: Outbox,
    *,
    sync: bool = False,
    connect: ConnectOne | None = None,
    max_batches: int = MAX_BATCHES,
) -> JobDef:
    """The ``queue.outbox_relay`` job with ``max_attempts`` 1, as in TS. ``sync=True`` gives the
    ``def`` form for the ``SyncWorker``. A run stops early after a lost lease or a cancel.
    ``max_batches`` takes ``settings.outbox.relay_max_batches``."""

    async def handle(_payload: Any, ctx: JobContext) -> None:
        await run_relay(
            outbox, connect=connect, stopped=lambda: _stopped(ctx), max_batches=max_batches
        )

    def handle_sync(_payload: Any, ctx: SyncJobContext) -> None:
        run = run_relay(
            outbox, connect=connect, stopped=lambda: _stopped(ctx), max_batches=max_batches
        )
        ctx.runner.run(run)

    return JobDef(OUTBOX_RELAY, handle_sync if sync else handle, max_attempts=1)


def _stopped(ctx: JobContext | SyncJobContext) -> bool:
    return ctx.lease_lost.is_set() or ctx.cancel_requested


def schedule_relay(scheduler: Scheduler, settings: QueueSettings) -> bool:
    """Add schedule ``queue.outbox_relay`` on ``outbox.relayCron`` when ``outbox.relay`` is
    true. Return True when it was added."""
    if not settings.outbox.relay:
        return False
    scheduler.add(OUTBOX_RELAY, settings.outbox.relay_cron, OUTBOX_RELAY)
    return True

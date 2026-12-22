"""The worker: claims jobs, runs their handlers with a heartbeat, and records the result."""

from __future__ import annotations

import asyncio
import contextlib
import inspect
import logging
import os
import socket
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from datetime import timedelta
from typing import Any, Protocol

import psycopg
from launchwright.db import as_tenant
from launchwright.kernel import (
    Clock,
    LaunchwrightError,
    SystemClock,
    trace_from_carrier,
    use_trace,
)

from ..drivers.queue.contract import (
    WAIT,
    CancellingQueueDriver,
    ClaimAffinity,
    ClaimedJob,
    LeaseLostHook,
    LostLease,
    QueueDriver,
    StatefulQueueDriver,
    WaitingQueueDriver,
    error_text,
)
from .affinity import Affinity, WorkerAffinity, wait_claim
from .context import JobContext, SaveState
from .effect_store import EffectStore, effect_store
from .effects import MAX_EFFECT_RESULT_BYTES, EffectQuota
from .job import (
    DEFAULT_BACKOFF,
    Backoff,
    JobDef,
    PermanentJobError,
    WaitFor,
    backoff_ms,
    is_permanent,
    lease_policies,
)
from .lanes import LaneRoutes
from .ledger import EffectLedger


def worker_owner() -> str:
    """A lease owner name that is unique per worker: host, process id and a random part."""
    return f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"


def unknown_job(kind: str) -> LaunchwrightError:
    """The error of a claimed job whose kind has no handler in this worker."""
    return LaunchwrightError(
        "queue.job.unknown", f"no handler for job kind '{kind}' in this worker"
    )


def check_handlers(jobs: Iterable[JobDef], *, sync: bool) -> dict[str, JobDef]:
    """The jobs by kind. Raise ``queue.job.handler`` for a handler of the other form."""
    found: dict[str, JobDef] = {}
    for j in jobs:
        if j.is_async == sync:
            want = "def" if sync else "async def"
            raise LaunchwrightError(
                "queue.job.handler",
                f"job '{j.kind}' needs a {want} handler in this worker",
                context={"kind": j.kind},
            )
        found[j.kind] = j
    return found


def state_saver(driver: QueueDriver, job_id: str, owner: str) -> SaveState | None:
    """The ``save_state`` of one claimed job, or None for a driver with no ``state_data``."""
    if not isinstance(driver, StatefulQueueDriver):
        return None

    async def save(data: object) -> None:
        await driver.save_state(job_id, data, owner)

    return save


def guarded_hook(hook: LeaseLostHook | None, log: logging.Logger) -> LeaseLostHook | None:
    """``hook`` with each error logged as ``queue.worker.lease_lost_failed``: the sweep has
    committed, so a failed hook changes no job."""
    if hook is None:
        return None
    call: Callable[[LostLease], object] = hook

    async def guarded(job: LostLease) -> None:
        try:
            outcome = call(job)
            if inspect.isawaitable(outcome):
                await outcome
        except Exception as error:  # noqa: BLE001 - the sweep committed; the hook error only logs
            log.warning(
                "queue.worker.lease_lost_failed id=%s kind=%s: %s",
                job.id,
                job.kind,
                error_text(error),
            )

    return guarded


def make_ledger(
    driver: QueueDriver,
    store: EffectStore | None,
    quota: EffectQuota | None,
    result_max_bytes: int = MAX_EFFECT_RESULT_BYTES,
) -> EffectLedger | None:
    """The effect ledger of ``driver``: ``store``, else the store of the driver, else None."""
    chosen = store or effect_store(driver)
    if chosen is None:
        return None
    return EffectLedger(chosen, _resume(driver), quota, result_max_bytes=result_max_bytes)


def _resume(driver: QueueDriver) -> Any:
    async def resume(event: str) -> int:
        if isinstance(driver, WaitingQueueDriver):
            return await driver.resume(event)
        return 0

    return resume


@dataclass(frozen=True)
class WorkerOptions:
    """The settings and hooks of a ``Worker``. Each field has the default of a worker with none."""

    concurrency: int = 4
    owner: str | None = None
    lease_ms: int = 30_000
    heartbeat_ms: int = 10_000
    poll_ms: int = 1_000
    backoff: Backoff | None = None
    logger: logging.Logger | None = None
    clock: Clock | None = None
    lanes: list[str] | None = None
    effects: EffectStore | None = None
    quota: EffectQuota | None = None
    affinity: Affinity | None = None
    routes: LaneRoutes | None = None
    on_lease_lost: LeaseLostHook | None = None
    effect_result_max_bytes: int = MAX_EFFECT_RESULT_BYTES


class Worker:
    """Runs the ``async def`` jobs of ``jobs`` from ``driver``, at most ``concurrency`` at once.

    ``run_once`` claims one batch and waits for it. ``run`` loops until ``stop`` is set, then waits
    for the running jobs. ``lanes`` limits a worker on the ``rabbitmq`` driver to the queues of
    those lanes; the caller passes only the jobs of those lanes, and ``routes`` when a lane
    matches a payload field. ``affinity`` lets the worker claim the jobs of its values too: one
    value, a set, or a function that the worker calls before each claim. A bad value raises
    ``queue.worker.affinity``. A failed function logs ``queue.worker.hook_failed`` and skips that
    claim. ``on_lease_lost`` gets each job whose lease the sweep of this worker ended.

    ``options`` holds the settings and hooks. A keyword argument with the name of a field of
    ``WorkerOptions`` replaces that field, and an unknown name raises ``TypeError``.
    """

    def __init__(
        self,
        driver: QueueDriver,
        jobs: Iterable[JobDef],
        options: WorkerOptions | None = None,
        **fields: Any,
    ) -> None:
        o = replace(options or WorkerOptions(), **fields)
        if o.concurrency < 1:
            raise LaunchwrightError(
                "queue.worker.concurrency", f"worker concurrency {o.concurrency} is below 1"
            )
        self.driver = driver
        self.jobs = check_handlers(jobs, sync=False)
        self.concurrency = o.concurrency
        self.owner = o.owner or worker_owner()
        self.lease_ms = o.lease_ms
        self.heartbeat_ms = o.heartbeat_ms
        self.poll_ms = o.poll_ms
        self.backoff = o.backoff
        self.lanes = o.lanes
        self.log = o.logger or logging.getLogger("launchwright.queue")
        self.clock: Clock = o.clock or SystemClock()
        self.ledger = make_ledger(driver, o.effects, o.quota, o.effect_result_max_bytes)
        self.affinity = o.affinity
        self._affinity = WorkerAffinity(o.affinity)
        self.routes = o.routes
        self._on_lease_lost = guarded_hook(o.on_lease_lost, self.log)
        self._policies = lease_policies(self.jobs.values())
        self._running: set[asyncio.Task[None]] = set()

    async def _claim(self, limit: int) -> list[ClaimedJob]:
        ready, affinity = self._affinity.resolve(self.log)
        if not ready:
            return []
        return await self.driver.claim(
            list(self.jobs),
            self.owner,
            self.lease_ms,
            limit,
            affinity=affinity,
            routes=self.routes,
        )

    async def run_once(self) -> int:
        """Claim into the free slots, run those jobs, and return the claimed count."""
        free = self.concurrency - len(self._running)
        if free < 1 or not self.jobs:
            return 0
        claimed = await self._claim(free)
        tasks = [self._start(j) for j in claimed]
        if tasks:
            await asyncio.gather(*tasks)
        return len(claimed)

    async def sweep(self) -> int:
        """End the expired leases with the lease loss policy of each kind of this worker."""
        return await self.driver.sweep(self._policies, self._on_lease_lost)

    def _start(self, j: ClaimedJob) -> asyncio.Task[None]:
        task = asyncio.create_task(self._execute(j))
        self._running.add(task)
        task.add_done_callback(self._running.discard)
        return task

    async def run(self, stop: asyncio.Event) -> None:
        """Claim and run jobs until ``stop`` is set. Sweeps expired leases on each idle poll."""
        while not stop.is_set():
            started = 0
            free = self.concurrency - len(self._running)
            if free > 0 and self.jobs:
                try:
                    claimed = await self._claim(free)
                except (LaunchwrightError, OSError) as error:
                    self.log.error("queue.worker.claim_failed: %s", error_text(error))
                    claimed = []
                for j in claimed:
                    self._start(j)
                started = len(claimed)
            if started == 0:
                woken = await self._idle(stop)
                if woken is not None:
                    self._start(woken)
                    continue
                await self.sweep()
        if self._running:
            await asyncio.gather(*self._running)

    async def _idle(self, stop: asyncio.Event) -> ClaimedJob | None:
        """Wait one poll interval, or less when ``stop`` is set. On the ``rabbitmq`` driver,
        ``wait_job`` waits instead and returns the job of a wake message. A worker with no job
        takes no wake message."""
        wait_job = getattr(self.driver, "wait_job", None) if self.jobs else None
        try:
            ready = False
            affinity: ClaimAffinity | None = None
            if wait_job is not None and self.concurrency > len(self._running):
                ready, affinity = self._affinity.resolve(self.log)
            if ready and wait_job is not None:
                found = await wait_claim(wait_job, self, affinity)
                return found if isinstance(found, ClaimedJob) else None
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), self.poll_ms / 1000)
        except (LaunchwrightError, OSError) as error:
            self.log.warning("queue.worker.idle_failed: %s", error_text(error))
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), self.poll_ms / 1000)
        return None

    async def _heartbeat(self, j: ClaimedJob, ctx: JobContext) -> None:
        while True:
            await self.clock.sleep(self.heartbeat_ms / 1000)
            try:
                if await self.driver.heartbeat(j.id, self.lease_ms, self.owner):
                    ctx.cancel.set()
            except (LaunchwrightError, psycopg.Error, OSError) as error:
                if isinstance(error, LaunchwrightError) and error.code == "queue.job.state":
                    self.log.warning("queue.job.lease_lost id=%s kind=%s", j.id, j.kind)
                    ctx.lease_lost.set()
                    return
                self.log.warning("queue.job.heartbeat_failed id=%s: %s", j.id, error_text(error))

    def _context(self, j: ClaimedJob) -> JobContext:
        return JobContext(
            id=j.id,
            kind=j.kind,
            attempts=j.attempts,
            max_attempts=j.max_attempts,
            tenant_id=j.tenant_id,
            last_error=j.last_error,
            lease_lost=asyncio.Event(),
            log=self.log.getChild(j.kind),
            owner=self.owner,
            ledger=self.ledger,
            state=j.state_data,
            saver=state_saver(self.driver, j.id, self.owner),
        )

    async def _execute(self, j: ClaimedJob) -> None:
        """Run one job inside the trace of its producer, else inside a new trace."""
        with use_trace(trace_from_carrier(j.trace)):
            await self._execute_in(j)

    async def _execute_in(self, j: ClaimedJob) -> None:
        ctx = self._context(j)
        beat = asyncio.create_task(self._heartbeat(j, ctx))
        definition = self.jobs.get(j.kind)
        failure: BaseException | None = None
        result: Any = None
        try:
            if definition is None:
                raise unknown_job(j.kind)
            with as_tenant(j.tenant_id):
                result = await definition.handle(definition.parse(j.payload), ctx)
        except Exception as error:  # noqa: BLE001 - every handler error is recorded on the job
            failure = error
        finally:
            beat.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await beat
        await finish(
            self,
            j,
            definition,
            failure,
            result,
            cancelled=ctx.cancel_requested,
            lease_lost=ctx.lease_lost.is_set(),
        )


async def _complete(
    driver: QueueDriver, j: ClaimedJob, owner: str, result: Any
) -> BaseException | None:
    """Complete the job. A result that is not JSON or passes 64 KB fails the job for good."""
    try:
        await driver.complete(j.id, owner, result)
    except LaunchwrightError as error:
        if error.code != "queue.job.result":
            raise
        return PermanentJobError(error.message, context=error.context)
    return None


class Finisher(Protocol):
    """What ``finish`` reads of a worker."""

    driver: QueueDriver
    owner: str
    clock: Clock
    log: logging.Logger
    backoff: Backoff | None


async def finish(
    worker: Finisher,
    j: ClaimedJob,
    definition: JobDef | None,
    failure: BaseException | None,
    result: Any,
    *,
    cancelled: bool = False,
    lease_lost: bool = False,
) -> None:
    """Record the end of one job: cancelled, complete, wait, retry or dead. A lost lease spends
    no attempt: the job stays for the sweeper, which gives the attempt back."""
    try:
        await _record(worker, j, definition, failure, result, cancelled, lease_lost)
    except LaunchwrightError as error:
        if error.code != "queue.job.state":
            raise
        worker.log.warning("queue.job.lease_lost id=%s kind=%s", j.id, j.kind)


def _lost(failure: BaseException) -> bool:
    return isinstance(failure, LaunchwrightError) and failure.code == "queue.lease.lost"


async def _record(
    worker: Finisher,
    j: ClaimedJob,
    definition: JobDef | None,
    failure: BaseException | None,
    result: Any,
    cancelled: bool,
    lease_lost: bool,
) -> None:
    driver = worker.driver
    if cancelled and isinstance(driver, CancellingQueueDriver):
        await driver.stop_cancelled(j.id, worker.owner)
        worker.log.info("queue.job.cancelled id=%s kind=%s", j.id, j.kind)
        return
    if failure is None:
        failure = await _complete(driver, j, worker.owner, result)
        if failure is None:
            return
    if isinstance(failure, WaitFor):
        if driver.supports(WAIT) and isinstance(driver, WaitingQueueDriver):
            until = failure.end(worker.clock.now())
            await driver.suspend(j.id, failure.event, until, worker.owner)
            worker.log.info("queue.job.waiting id=%s kind=%s", j.id, j.kind)
            return
        failure = PermanentJobError(
            f"queue driver '{driver.name}' lacks the capability '{WAIT}'",
            context={"event": failure.event},
        )
    if lease_lost or _lost(failure):
        worker.log.warning("queue.job.lease_lost id=%s kind=%s", j.id, j.kind)
        return
    await _fail(worker, j, definition, failure)


async def _fail(
    worker: Finisher, j: ClaimedJob, definition: JobDef | None, failure: BaseException
) -> None:
    """Move the job to ``failed`` with a backoff retry, or to ``dead``."""
    retry_at = None
    if definition is not None and not is_permanent(failure):
        delay = backoff_ms(j.attempts, definition.backoff or worker.backoff or DEFAULT_BACKOFF)
        retry_at = worker.clock.now() + timedelta(milliseconds=delay)
    worker.log.warning(
        "queue.job.failed id=%s kind=%s attempts=%d/%d: %s",
        j.id,
        j.kind,
        j.attempts,
        j.max_attempts,
        error_text(failure),
    )
    await worker.driver.fail(j.id, error_text(failure), retry_at, worker.owner)

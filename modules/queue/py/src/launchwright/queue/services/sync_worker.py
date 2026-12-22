"""The ``SyncWorker``: runs ``def`` handlers on the main thread.

The main thread claims one job, runs its handler and records the end. A heartbeat thread renews
the lease, unless ``heartbeat_ms`` is None. The driver calls run on one ``SyncRunner`` loop, so
the worker shares the SQL of the async ``Worker``. SIGTERM and SIGHUP start a drain: no new
claim, and the running job gets ``drain_s`` seconds to end.
"""

from __future__ import annotations

import ctypes
import logging
import signal
import threading
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from types import FrameType
from typing import Any

import psycopg
from launchwright.db import as_tenant
from launchwright.kernel import (
    Clock,
    LaunchwrightError,
    SyncRunner,
    SystemClock,
    trace_from_carrier,
    use_trace,
)

from ..drivers.queue.contract import (
    ClaimAffinity,
    ClaimedJob,
    LeaseLostHook,
    QueueDriver,
    error_text,
)
from .affinity import Affinity, WorkerAffinity, wait_claim
from .context import SyncJobContext
from .effect_store import EffectStore
from .effects import MAX_EFFECT_RESULT_BYTES, EffectQuota
from .job import Backoff, JobDef, lease_policies
from .lanes import LaneRoutes
from .worker import (
    check_handlers,
    finish,
    guarded_hook,
    make_ledger,
    state_saver,
    unknown_job,
    worker_owner,
)

type BeforeClaim = Callable[[], bool | None]
"""Runs before each claim. False skips the claim, and the worker idles one poll interval."""
type OnIdle = Callable[[], None]
"""Runs after each pass that claimed no job, after the sweep."""
type Beat = Callable[[SyncJobContext], None]
"""Runs on the heartbeat thread after each lease renewal, with the context of the job."""

DRAIN_SIGNALS = (signal.SIGTERM, signal.SIGHUP)
_FAILED = object()


class _DrainTimeout(BaseException):
    """Stops a handler that outlasts the drain. The ``except Exception`` that records a handler
    error does not catch it."""


def _interrupt(thread_id: int) -> bool:
    """Raise ``_DrainTimeout`` in the thread ``thread_id`` at its next Python instruction. False
    when no thread has that id.

    ``_thread.interrupt_main`` does nothing when the process ignores SIGINT, as a process that a
    shell starts in the background does. A handler inside one long C call gets the exception
    only when that call returns."""
    found: int = ctypes.pythonapi.PyThreadState_SetAsyncExc(
        ctypes.c_ulong(thread_id), ctypes.py_object(_DrainTimeout)
    )
    return found == 1


def _clear_interrupt(thread_id: int) -> None:
    """Drop a ``_DrainTimeout`` that ``_interrupt`` set and the thread has not raised yet."""
    ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(thread_id), None)


@dataclass(frozen=True)
class SyncWorkerOptions:
    """The settings and hooks of a ``SyncWorker``. Each field has the default of a worker with
    none."""

    owner: str | None = None
    lease_ms: int = 30_000
    heartbeat_ms: int | None = 10_000
    poll_ms: int = 1_000
    drain_s: float = 60
    backoff: Backoff | None = None
    logger: logging.Logger | None = None
    clock: Clock | None = None
    lanes: list[str] | None = None
    effects: EffectStore | None = None
    quota: EffectQuota | None = None
    runner: SyncRunner | None = None
    affinity: Affinity | None = None
    routes: LaneRoutes | None = None
    on_lease_lost: LeaseLostHook | None = None
    before_claim: BeforeClaim | None = None
    on_idle: OnIdle | None = None
    beat: Beat | None = None
    effect_result_max_bytes: int = MAX_EFFECT_RESULT_BYTES


class SyncWorker:
    """Runs the ``def`` jobs of ``jobs`` from ``driver``, one at a time.

    ``affinity``, ``routes`` and ``on_lease_lost`` are those of ``Worker``. ``before_claim``,
    ``on_idle`` and ``beat`` are hooks of the loop. An error of a hook is logged as
    ``queue.worker.hook_failed`` and stops nothing; a failed ``before_claim`` or affinity
    function skips the claim. ``heartbeat_ms=None`` starts no heartbeat thread, and the lease
    then ends after ``lease_ms``. A driver whose ``shares_connection`` is True, such as one of
    ``bind_queue``, refuses a heartbeat thread with ``queue.worker.heartbeat``.

    ``options`` holds the settings and hooks. A keyword argument with the name of a field of
    ``SyncWorkerOptions`` replaces that field, and an unknown name raises ``TypeError``.
    """

    def __init__(
        self,
        driver: QueueDriver,
        jobs: Iterable[JobDef],
        options: SyncWorkerOptions | None = None,
        **fields: Any,
    ) -> None:
        o = replace(options or SyncWorkerOptions(), **fields)
        if o.heartbeat_ms is not None and getattr(driver, "shares_connection", False):
            raise LaunchwrightError(
                "queue.worker.heartbeat",
                f"queue driver '{driver.name}' shares one connection with the caller, so a"
                " heartbeat thread would use it at the same time; pass heartbeat_ms=None",
                context={"driver": driver.name},
            )
        self._affinity = WorkerAffinity(o.affinity)
        self.driver = driver
        self.jobs = check_handlers(jobs, sync=True)
        self.owner = o.owner or worker_owner()
        self.lease_ms = o.lease_ms
        self.heartbeat_ms = o.heartbeat_ms
        self.poll_ms = o.poll_ms
        self.drain_s = o.drain_s
        self.backoff = o.backoff
        self.lanes = o.lanes
        self.log = o.logger or logging.getLogger("launchwright.queue")
        self.clock: Clock = o.clock or SystemClock()
        self.runner = o.runner or SyncRunner("launchwright-queue-sync")
        self.ledger = make_ledger(driver, o.effects, o.quota, o.effect_result_max_bytes)
        self.affinity = o.affinity
        self.routes = o.routes
        self._on_lease_lost = guarded_hook(o.on_lease_lost, self.log)
        self._before_claim = o.before_claim
        self._on_idle = o.on_idle
        self._beat = o.beat
        self._refused = False
        self._policies = lease_policies(self.jobs.values())
        self._stopping = threading.Event()
        self._drain_deadline: float | None = None
        # The thread of the running handler, None between handlers. The lock makes the check and
        # the interrupt of the heartbeat one step against the end of the handler.
        self._handler_thread: int | None = None
        self._interrupt_lock = threading.Lock()

    @property
    def stopping(self) -> bool:
        """True after ``stop`` or a drain signal: the worker claims no new job."""
        return self._stopping.is_set()

    def stop(self) -> None:
        """Start the drain: no new claim, and the running job gets ``drain_s`` to end."""
        if not self._stopping.is_set():
            self._drain_deadline = self.clock.timestamp() + self.drain_s
            self._stopping.set()

    def run_once(self) -> int:
        """Claim one job and run it. Return the claimed count."""
        if not self.jobs or self.stopping:
            return 0
        ready = self._may_claim()
        affinity: ClaimAffinity | None = None
        if ready:
            ready, affinity = self._affinity.resolve(self.log)
        self._refused = not ready
        if self._refused:
            return 0
        call = self.driver.claim(
            list(self.jobs),
            self.owner,
            self.lease_ms,
            1,
            affinity=affinity,
            routes=self.routes,
        )
        claimed = self.runner.run(call)
        for j in claimed:
            self._run_claimed(j)
        return len(claimed)

    def sweep(self) -> int:
        """End the expired leases with the lease loss policy of each kind of this worker."""
        return self.runner.run(self.driver.sweep(self._policies, self._on_lease_lost))

    def _may_claim(self) -> bool:
        if self._before_claim is None:
            return True
        answer = self._hook("before_claim", self._before_claim)
        return answer is not False and answer is not _FAILED

    def _hook(self, name: str, hook: Callable[..., Any], *args: Any) -> Any:
        """Run one hook. An error is logged and gives ``_FAILED``."""
        try:
            return hook(*args)
        except Exception as error:  # noqa: BLE001 - a hook error must not stop the worker
            self.log.error("queue.worker.hook_failed hook=%s: %s", name, error_text(error))
            return _FAILED

    def run(self, *, signals: bool = True) -> None:
        """Claim and run jobs until ``stop`` or a drain signal. With ``signals``, SIGTERM and
        SIGHUP start the drain while ``run`` lasts (the main thread only)."""
        previous = self._install() if signals else {}
        try:
            while not self.stopping:
                try:
                    started = self.run_once()
                except (LaunchwrightError, psycopg.Error, OSError) as error:
                    self.log.error("queue.worker.claim_failed: %s", error_text(error))
                    started = 0
                if started == 0 and not self.stopping:
                    self._idle()
        except _DrainTimeout:
            self.log.error("queue.worker.drain_timeout owner=%s", self.owner)
        finally:
            for signum, handler in previous.items():
                signal.signal(signum, handler)

    def _install(self) -> dict[int, Any]:
        def drain(signum: int, frame: FrameType | None) -> None:
            self.log.info("queue.worker.draining signal=%d", signum)
            self.stop()

        return {signum: signal.signal(signum, drain) for signum in DRAIN_SIGNALS}

    def _idle(self) -> None:
        # A worker with no job takes no wake message: it can run none of their jobs.
        wait_job = getattr(self.driver, "wait_job", None) if self.jobs else None
        try:
            ready = False
            affinity: ClaimAffinity | None = None
            if wait_job is not None and not self._refused:
                ready, affinity = self._affinity.resolve(self.log)
            if not ready or wait_job is None:
                self._stopping.wait(self.poll_ms / 1000)
            else:
                call = wait_claim(wait_job, self, affinity)
                found = self.runner.run(call)
                if isinstance(found, ClaimedJob):
                    self._run_claimed(found)
                    return
            self.sweep()
        except (LaunchwrightError, psycopg.Error, OSError) as error:
            self.log.warning("queue.worker.idle_failed: %s", error_text(error))
            self._stopping.wait(self.poll_ms / 1000)
        if self._on_idle is not None:
            self._hook("on_idle", self._on_idle)

    def _run_claimed(self, j: ClaimedJob) -> None:
        if self.stopping:
            self.runner.run(self.driver.release(j.id, self.owner))
            self.log.info("queue.job.released id=%s kind=%s", j.id, j.kind)
            return
        self._execute(j)

    def _context(self, j: ClaimedJob) -> SyncJobContext:
        return SyncJobContext(
            id=j.id,
            kind=j.kind,
            attempts=j.attempts,
            max_attempts=j.max_attempts,
            tenant_id=j.tenant_id,
            last_error=j.last_error,
            log=self.log.getChild(j.kind),
            owner=self.owner,
            runner=self.runner,
            ledger=self.ledger,
            state=j.state_data,
            saver=state_saver(self.driver, j.id, self.owner),
        )

    def _execute(self, j: ClaimedJob) -> None:
        """Run one job inside the trace of its producer, else inside a new trace."""
        with use_trace(trace_from_carrier(j.trace)):
            self._execute_in(j)

    def _execute_in(self, j: ClaimedJob) -> None:
        ctx = self._context(j)
        with self._interrupt_lock:
            self._handler_thread = threading.get_ident()
        done = threading.Event()
        beat = self._start_heartbeat(j, ctx, done)
        definition = self.jobs.get(j.kind)
        failure: BaseException | None = None
        result: Any = None
        returned = [False]
        try:
            try:
                if definition is None:
                    raise unknown_job(j.kind)
                with as_tenant(j.tenant_id):
                    result = definition.handle(definition.parse(j.payload), ctx)
            except Exception as error:  # noqa: BLE001 - every handler error is recorded on the job
                failure = error
            returned[0] = True
            self._end_handler(done, beat)
        except _DrainTimeout:
            # An interrupt that the heartbeat sent as the handler returned arrives late: the
            # handler ended, so its outcome is recorded.
            self._end_handler(done, beat)
            if not returned[0]:
                raise
        lost = ctx.lease_lost.is_set()
        ended = finish(
            self, j, definition, failure, result, cancelled=ctx.cancel_requested, lease_lost=lost
        )
        self.runner.run(ended)

    def _end_handler(self, done: threading.Event, beat: threading.Thread | None) -> None:
        """Mark the handler as ended, so the heartbeat never interrupts it, and stop the
        heartbeat thread."""
        with self._interrupt_lock:
            if self._handler_thread is not None:
                _clear_interrupt(self._handler_thread)
            self._handler_thread = None
        done.set()
        if beat is not None:
            beat.join()

    def _interrupt_handler(self) -> bool:
        """Interrupt the running handler after the drain. False when no handler runs, or when
        the interrupt reaches no thread (logged as ``queue.worker.interrupt_failed``)."""
        with self._interrupt_lock:
            thread = self._handler_thread
            if thread is None:
                return False
            if _interrupt(thread):
                return True
        self.log.error("queue.worker.interrupt_failed owner=%s thread=%d", self.owner, thread)
        return False

    def _start_heartbeat(
        self, j: ClaimedJob, ctx: SyncJobContext, done: threading.Event
    ) -> threading.Thread | None:
        """The heartbeat thread of one job, started, or None without ``heartbeat_ms``."""
        if self.heartbeat_ms is None:
            return None
        beat = threading.Thread(
            target=self._heartbeat,
            args=(j, ctx, done, self.heartbeat_ms, self.clock.timestamp()),
            name=f"lw-heartbeat-{j.id}",
            daemon=True,
        )
        beat.start()
        return beat

    def _heartbeat(
        self,
        j: ClaimedJob,
        ctx: SyncJobContext,
        done: threading.Event,
        every_ms: int,
        renewed: float,
    ) -> None:
        while not done.wait(every_ms / 1000):
            if self._past_drain():
                if self._interrupt_handler():
                    ctx.lease_lost.set()
                return
            try:
                if self.runner.run(self.driver.heartbeat(j.id, self.lease_ms, self.owner)):
                    ctx.cancel.set()
                renewed = self.clock.timestamp()
                if self._beat is not None:
                    self._hook("beat", self._beat, ctx)
            except (LaunchwrightError, psycopg.Error, OSError) as error:
                if self._lost(j, error, renewed):
                    ctx.lease_lost.set()
                    return

    def _lost(self, j: ClaimedJob, error: Exception, renewed: float) -> bool:
        """True when a failed renewal ends the lease: another owner holds the job, or the lease
        ran out since the last renewal."""
        expired = self.clock.timestamp() - renewed >= self.lease_ms / 1000
        if expired or (isinstance(error, LaunchwrightError) and error.code == "queue.job.state"):
            self.log.warning("queue.job.lease_lost id=%s kind=%s", j.id, j.kind)
            return True
        self.log.warning("queue.job.heartbeat_failed id=%s: %s", j.id, error_text(error))
        return False

    def _past_drain(self) -> bool:
        deadline = self._drain_deadline
        return deadline is not None and self.clock.timestamp() >= deadline

    def close(self) -> None:
        """Stop the runner loop of the worker."""
        self.runner.close()

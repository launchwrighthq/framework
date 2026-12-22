"""The interval runner: short periodic work on one process, never twice at once.

TS twin: ``services/interval.mts``. Each run of a task holds the leader lock ``<name>`` (or its
``lock``), so one process of the fleet runs it. A sticky runner keeps the lock between runs. A tick
reports ``ran``, ``failed``, ``busy``, ``not_leader`` or ``not_ready``. A ``def`` task runs on a
worker thread, an ``async def`` task on the loop.
"""

from __future__ import annotations

import asyncio
import inspect
import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

from launchwright.kernel import Clock, LaunchwrightError, SystemClock

from ..drivers.queue.contract import error_text
from .leader import ConnectOne, LeaderLock

type IntervalOutcome = Literal["ran", "failed", "busy", "not_leader", "not_ready"]
type IntervalWork = Callable[[], Any]
"""A ``def`` or an ``async def`` with no arguments. Its return value is dropped."""
type Every = float | Callable[[], float]
"""Seconds between two ticks, or a function that gives them, read before each wait."""


@dataclass
class _Task:
    name: str
    every: Callable[[], float]
    work: IntervalWork
    leader: bool
    at_start: bool
    lock: Callable[[], str]
    last_every: float


class IntervalRunner:
    """Runs named tasks every ``every_s`` seconds.

    With ``url`` (or ``connect``), each run takes the leader lock of its task name and gives it
    back after the run. With ``sticky``, the runner keeps each lock after a run, so the leader
    stays the leader; ``stop`` gives the locks back. Without a database, every task runs as if
    it led. ``ready`` gates the ticks: a tick before it returns True reports ``not_ready``. A
    failed run logs ``queue.interval.failed``, and the next tick runs as usual.
    """

    def __init__(
        self,
        *,
        url: str | None = None,
        connect: ConnectOne | None = None,
        clock: Clock | None = None,
        logger: logging.Logger | None = None,
        ready: Callable[[], bool] | None = None,
        sticky: bool = False,
    ) -> None:
        self._url = url
        self._connect = connect
        self.sticky = sticky
        self._held: dict[str, LeaderLock] = {}
        self._clock: Clock = clock or SystemClock()
        self._log = logger or logging.getLogger("launchwright.queue")
        self._ready = ready
        self._tasks: dict[str, _Task] = {}
        self._running: set[str] = set()
        self._stopped = False

    @property
    def names(self) -> list[str]:
        """The names of the registered tasks."""
        return list(self._tasks)

    def every(
        self,
        name: str,
        every_s: Every,
        work: IntervalWork,
        *,
        leader: bool = True,
        at_start: bool = False,
        lock: str | Callable[[], str] | None = None,
    ) -> None:
        """Add a task. ``every_s`` is a number of seconds, or a function read before each wait,
        so a config change takes effect at the next run. ``lock`` is the leader lock of the runs
        when it is not the task name; a function is read at each run. Raise
        ``queue.interval.duplicate`` for a second task of one name and ``queue.interval.every``
        for an interval that is not positive."""
        if name in self._tasks:
            raise LaunchwrightError(
                "queue.interval.duplicate",
                f'An interval task named "{name}" exists.',
                context={"name": name},
            )
        read = every_s if callable(every_s) else (lambda: every_s)
        first = _positive(name, read())
        task = _Task(name, read, work, leader, at_start, _lock_name(name, lock), first)
        self._tasks[name] = task

    def interval(self, name: str) -> float:
        """The seconds of the next wait of task ``name``. A function that gives a value that is
        not positive, or raises, logs ``queue.interval.every``, and the last good value stays."""
        task = self._tasks[name]
        try:
            task.last_every = _positive(name, task.every())
        except Exception as error:  # noqa: BLE001 - a bad interval must not end the task loop
            self._log.error("queue.interval.every name=%s: %s", name, error_text(error))
        return task.last_every

    async def tick(self, name: str) -> IntervalOutcome:
        """Run one tick of task ``name`` now. Raise ``queue.interval.unknown`` for a name
        without a task."""
        task = self._tasks.get(name)
        if task is None:
            raise LaunchwrightError(
                "queue.interval.unknown",
                f'No interval task named "{name}".',
                context={"name": name},
            )
        if self._ready is not None and not self._ready():
            return "not_ready"
        if name in self._running:
            self._log.debug("queue.interval.busy name=%s", name)
            return "busy"
        self._running.add(name)
        try:
            return await self._execute(task)
        finally:
            self._running.discard(name)

    def _leads(self, task: _Task) -> bool:
        """True when a run of ``task`` takes a leader lock."""
        return task.leader and (self._url is not None or self._connect is not None)

    async def _lock(self, task: _Task) -> LeaderLock | None:
        """The leader lock of one run. A sticky runner keeps one lock per task, and gives back
        the old one when the lock name of the task changes."""
        if not self._leads(task):
            return None
        name = task.lock()
        if not self.sticky:
            return LeaderLock(name, self._url or "", connect=self._connect)
        held = self._held.get(task.name)
        if held is not None and held.name != name:
            await _release(held, task.name, self._log)
            held = None
        if held is None:
            held = LeaderLock(name, self._url or "", connect=self._connect)
            self._held[task.name] = held
        return held

    async def _execute(self, task: _Task) -> IntervalOutcome:
        if self._stopped and self._leads(task):
            return "not_leader"
        lock = await self._lock(task)
        failure: BaseException | None = None
        try:
            if lock is not None and not await lock.acquire():
                return "not_leader"
            # The runner can stop while the run waits for the lock. The work must not start then,
            # and a sticky runner must not keep a lock that ``stop`` no longer sees.
            if lock is not None and self._stopped:
                if self.sticky:
                    self._held.pop(task.name, None)
                    await _release(lock, task.name, self._log)
                return "not_leader"
            await _call(task.work)
        except Exception as error:  # noqa: BLE001 - a run error goes to the log, as in TS
            failure = error
        finally:
            if lock is not None and not self.sticky:
                await _release(lock, task.name, self._log)
        if failure is None:
            return "ran"
        self._log.error("queue.interval.failed name=%s: %s", task.name, error_text(failure))
        return "failed"

    async def stop(self) -> None:
        """Give back the locks that a sticky runner keeps. ``serve`` calls it at its end. A run
        that waits for its lock then starts no work and reports ``not_leader``, and so does each
        later tick of a task with a leader lock until the next ``serve``."""
        self._stopped = True
        held, self._held = self._held, {}
        for task, lock in held.items():
            await _release(lock, task, self._log)

    async def serve(self, stop: asyncio.Event) -> None:
        """Tick each task on its interval until ``stop`` is set, then wait for the open runs."""
        self._stopped = False
        loops = [asyncio.create_task(self._loop(task, stop)) for task in self._tasks.values()]
        await stop.wait()
        self._stopped = True
        for loop in loops:
            loop.cancel()
        await asyncio.gather(*loops, return_exceptions=True)
        await self.stop()

    def serve_sync(self, stop: threading.Event) -> None:
        """``serve`` for a sync process: blocks until ``stop`` is set."""

        async def main() -> None:
            done = asyncio.Event()
            loop = asyncio.get_running_loop()
            watcher = threading.Thread(
                target=lambda: (stop.wait(), loop.call_soon_threadsafe(done.set)), daemon=True
            )
            watcher.start()
            await self.serve(done)

        asyncio.run(main())

    async def _loop(self, task: _Task, stop: asyncio.Event) -> None:
        open_runs: set[asyncio.Task[IntervalOutcome]] = set()
        try:
            if task.at_start:
                _keep(open_runs, asyncio.create_task(self.tick(task.name)))
            while not stop.is_set():
                await self._clock.sleep(self.interval(task.name))
                _keep(open_runs, asyncio.create_task(self.tick(task.name)))
        finally:
            if open_runs:
                await asyncio.gather(*open_runs, return_exceptions=True)


def _lock_name(name: str, lock: str | Callable[[], str] | None) -> Callable[[], str]:
    if callable(lock):
        return lock
    fixed = name if lock is None else lock
    return lambda: fixed


def _positive(name: str, seconds: float) -> float:
    if not seconds > 0:
        raise LaunchwrightError(
            "queue.interval.every",
            f'Interval task "{name}": {seconds} s is not positive.',
            context={"name": name},
        )
    return seconds


def _keep(runs: set[asyncio.Task[IntervalOutcome]], run: asyncio.Task[IntervalOutcome]) -> None:
    runs.add(run)
    run.add_done_callback(runs.discard)


async def _call(work: IntervalWork) -> None:
    if inspect.iscoroutinefunction(work):
        await work()
        return
    outcome: Any = await asyncio.to_thread(work)
    if inspect.isawaitable(outcome):
        await outcome


async def _release(lock: LeaderLock, name: str, log: logging.Logger) -> None:
    try:
        await lock.release()
    except LaunchwrightError as error:
        log.warning("queue.interval.release_failed name=%s: %s", name, error_text(error))

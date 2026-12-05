"""The flush timer of the Python metrics drivers and the flush at stop."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Awaitable

from launchwright.kernel import Clock
from launchwright.observe.drivers.metrics.contract import MetricsDriver
from launchwright.observe.services.managers import ErrorManager, LogManager, MetricsManager

_log = logging.getLogger("launchwright.observe")


def error_code(error: BaseException) -> str:
    """The ``code`` of a framework error, else the class name of the error."""
    code = getattr(error, "code", None)
    return code if isinstance(code, str) else type(error).__name__


class ObserveFlush:
    """Flushes each built metrics driver with ``interval_ms`` above 0 at that interval, as the TS
    driver timer does. One task per driver runs on the loop that calls ``start``: in a
    ``SyncContainer`` that is the loop of its ``SyncRunner``. A driver that no caller built is
    not built and not flushed. A log driver has no timer here: it sends on its own. ``stop`` ends
    the timers, then flushes every built metrics driver, log driver of ``logs`` and error tracker
    once, so a process loses no buffered line at its end. A log flush blocks, so it runs in a
    worker thread. A failed flush is logged on ``launchwright.observe``, and the rest goes on.
    """

    def __init__(
        self,
        metrics: MetricsManager,
        errors: ErrorManager,
        clock: Clock,
        logs: LogManager | None = None,
    ) -> None:
        self._metrics = metrics
        self._errors = errors
        self._logs = logs
        self._clock = clock
        self._loop: asyncio.AbstractEventLoop | None = None
        self._tasks: dict[str, asyncio.Task[None]] = {}

    def start(self) -> None:
        """Start a timer for each built driver and for each driver built later. Call it on the
        loop of the container."""
        self._loop = asyncio.get_running_loop()
        self._metrics.on_built(self._built)
        for name, driver in self._metrics.built().items():
            self._watch(name, driver)

    def _built(self, name: str, driver: MetricsDriver) -> None:
        # Any thread builds a driver. The timer starts on the loop of the container.
        loop = self._loop
        if loop is not None and not loop.is_closed():
            loop.call_soon_threadsafe(self._watch, name, driver)

    def _watch(self, name: str, driver: MetricsDriver) -> None:
        old = self._tasks.pop(name, None)
        if old is not None:
            old.cancel()
        interval = getattr(driver, "interval_ms", 0)
        if self._loop is not None and interval > 0:
            # Every replica, and every process, flushes its own buffers on its own timer.
            timer = self._every(name, driver, interval / 1000)
            self._tasks[name] = self._loop.create_task(timer, name=f"observe-flush-{name}")

    async def _every(self, name: str, driver: MetricsDriver, seconds: float) -> None:
        while True:
            await self._clock.sleep(seconds)
            await _flush(driver.flush(), "observe.metrics.flush_failed", name)

    async def stop(self) -> None:
        """End the timers, then flush every built metrics driver, log driver and error tracker
        once. The metrics go first, because the ``log`` metrics driver writes log lines."""
        if self._loop is not None:
            self._metrics.off_built(self._built)
            self._loop = None
        tasks = list(self._tasks.values())
        self._tasks.clear()
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        for name, driver in self._metrics.built().items():
            await _flush(driver.flush(), "observe.metrics.flush_failed", name)
        for name, log in (self._logs.built() if self._logs is not None else {}).items():
            await _flush(asyncio.to_thread(log.flush), "observe.logs.flush_failed", name)
        for name, tracker in self._errors.built().items():
            await _flush(tracker.flush(), "observe.errors.flush_failed", name)


async def _flush(call: Awaitable[None], event: str, name: str) -> None:
    try:
        await call
    except Exception as error:  # noqa: BLE001 - the timer and the stop go on; the line names it
        _log.warning(event, extra={"driver": name, "code": error_code(error)})

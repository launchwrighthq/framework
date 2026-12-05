"""Exception records of the stdlib loggers to the error tracker."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import Any

from launchwright.kernel import Clock
from launchwright.kernel.logger import RECORD_ATTRS
from launchwright.observe.drivers.errors.contract import ErrorContext, ErrorLevel
from launchwright.observe.services.flush import error_code
from launchwright.observe.services.managers import ErrorManager
from launchwright.observe.settings import DRAIN_SECONDS

OBSERVE_LOGGER = "launchwright.observe"

_log = logging.getLogger(OBSERVE_LOGGER)


def record_extra(record: logging.LogRecord) -> dict[str, Any]:
    """The fields that a caller added to ``record`` (``extra=``), without the stdlib attributes."""
    return {k: v for k, v in vars(record).items() if k not in RECORD_ATTRS}


class ErrorCapture(logging.Handler):
    """A stdlib handler that sends each record of level ERROR and up with ``exc_info`` to the
    default error tracker of ``errors``. ``setup(..., capture=...)`` adds it to the root logger.

    ``emit`` never blocks and never calls the tracker: it hands the record to the loop of
    ``start_capture`` with ``call_soon_threadsafe``. That loop puts it on a queue of ``limit``
    records, and a full queue drops it. A record of a logger under ``launchwright.observe`` is
    skipped, so a failed send cannot loop. ``stop_capture`` ends it. The class has no async
    method, so ``SyncContainer.get`` gives the handler itself.
    """

    def __init__(self, errors: ErrorManager, *, limit: int = 1000) -> None:
        super().__init__(level=logging.ERROR)
        self.app = ""
        self.process = ""
        self.dropped = 0
        self.pending = 0
        self._errors = errors
        self._limit = limit
        self._loop: asyncio.AbstractEventLoop | None = None
        self._queue: asyncio.Queue[logging.LogRecord] | None = None
        self._sender: asyncio.Task[None] | None = None

    def bind(self, app: str, process: str) -> None:
        """Set the ``app`` and ``process`` tags of each event."""
        self.app, self.process = app, process

    def emit(self, record: logging.LogRecord) -> None:
        if record.exc_info is None or record.exc_info[1] is None:
            return
        if record.name == OBSERVE_LOGGER or record.name.startswith(f"{OBSERVE_LOGGER}."):
            return
        loop = self._loop
        if loop is None or loop.is_closed():
            self.dropped += 1
            return
        loop.call_soon_threadsafe(self._put, record)

    def _put(self, record: logging.LogRecord) -> None:
        if self._queue is None:
            self.dropped += 1
            return
        try:
            self._queue.put_nowait(record)
        except asyncio.QueueFull:
            self.dropped += 1
            return
        self.pending += 1

    def context(self, record: logging.LogRecord) -> ErrorContext:
        """The context of the event of ``record``: its level, tags and extra fields."""
        tags = {"logger": record.name, "app": self.app, "process": self.process}
        level: ErrorLevel = "fatal" if record.levelno >= logging.CRITICAL else "error"
        return {"level": level, "tags": tags, "extra": record_extra(record)}


def start_capture(capture: ErrorCapture) -> None:
    """Start the sender of ``capture`` on the running loop."""
    capture._loop = asyncio.get_running_loop()
    capture._queue = asyncio.Queue(maxsize=capture._limit)
    capture._sender = capture._loop.create_task(_send(capture), name="observe-error-capture")


async def _send(capture: ErrorCapture) -> None:
    queue = capture._queue
    if queue is None:
        return
    while True:
        record = await queue.get()
        error = record.exc_info[1] if record.exc_info else None
        try:
            await capture._errors.driver().capture(error, capture.context(record))
        except Exception as failure:  # noqa: BLE001 - one failed send must not stop the sender
            _log.warning("observe.errors.capture_failed", extra={"code": error_code(failure)})
        capture.pending -= 1
        queue.task_done()


async def stop_capture(
    capture: ErrorCapture, clock: Clock, drain_seconds: float = DRAIN_SECONDS
) -> None:
    """Take ``capture`` off the root logger, wait ``drain_seconds`` at most for the queue, stop
    the sender, and log ``observe.errors.dropped`` with the count of records it did not send."""
    logging.getLogger().removeHandler(capture)
    queue, sender = capture._queue, capture._sender
    capture._loop = None
    if queue is not None:
        drained = asyncio.ensure_future(queue.join())
        timer = asyncio.ensure_future(clock.sleep(drain_seconds))
        await asyncio.wait({drained, timer}, return_when=asyncio.FIRST_COMPLETED)
        for waiter in (drained, timer):
            waiter.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await waiter
    if sender is not None:
        sender.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await sender
    lost = capture.dropped + capture.pending
    if lost > 0:
        _log.warning("observe.errors.dropped", extra={"count": lost})

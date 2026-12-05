"""The base of a log driver that sends its lines in batches from one daemon thread."""

from __future__ import annotations

from typing import Protocol

from launchwright.kernel import BaseDriver, Stamp
from launchwright.observe.drivers.log.contract import (
    SPEC_VERSION,
    LogLine,
    LogRecord,
    driver_stamp,
    to_line,
)
from launchwright.observe.services.batch import LineBatch
from launchwright.observe.services.http import SyncTransport, urllib_sync_transport


class BatchSettings(Protocol):
    """The settings that the batch of a driver reads."""

    timeout_ms: int
    batch_size: int
    flush_ms: int
    max_lines: int
    flush_deadline_seconds: float


class BatchLogDriver(BaseDriver):
    """``write()`` returns at once. A daemon thread calls ``_send`` with each batch, and
    ``flush()`` waits for it. A subclass gives ``_send``."""

    def __init__(
        self,
        name: str,
        settings: BatchSettings,
        *,
        transport: SyncTransport | None,
        stamp: Stamp | None,
    ) -> None:
        super().__init__(name, SPEC_VERSION, ["batch"])
        self._stamp = driver_stamp(stamp)
        self._transport = transport or urllib_sync_transport(settings.timeout_ms / 1000)
        self._batch = LineBatch(
            self._send,
            settings.batch_size,
            settings.flush_ms,
            driver=name,
            max_lines=settings.max_lines,
        )
        self._flush_deadline_s = settings.flush_deadline_seconds

    def write(self, record: LogRecord) -> None:
        self._batch.push(to_line(record, self._stamp))

    def flush(self) -> None:
        self._batch.flush(self._flush_deadline_s)

    @property
    def dropped_lines(self) -> int:
        """The lines that a full queue dropped."""
        return self._batch.dropped

    @property
    def pending_lines(self) -> int:
        """The lines that wait for a send."""
        return self._batch.pending

    def _send(self, lines: list[LogLine]) -> None:
        raise NotImplementedError(f"{type(self).__name__} gives no _send")

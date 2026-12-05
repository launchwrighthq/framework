"""The ``fake`` log driver: keeps every line in memory, for tests."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import BaseDriver, LaunchwrightError, Stamp
from launchwright.observe.drivers.log.contract import (
    SPEC_VERSION,
    LogLine,
    LogRecord,
    driver_stamp,
    to_line,
)


class FakeLogDriver(BaseDriver):
    """Keeps every line after redaction in ``lines``. ``flushes`` counts the ``flush`` calls.
    While ``flush_failures`` is above 0, a flush takes one off and raises ``observe.log.send``,
    as a failed real send does."""

    def __init__(
        self,
        cfg: dict[str, Any] | None = None,
        *,
        stamp: Stamp | None = None,
        flush_failures: int = 0,
    ) -> None:
        super().__init__("fake", SPEC_VERSION, [])
        self.lines: list[LogLine] = []
        self.flushes = 0
        self.flush_failures = flush_failures
        self._stamp = driver_stamp(stamp)

    def write(self, record: LogRecord) -> None:
        self.lines.append(to_line(record, self._stamp))

    def flush(self) -> None:
        self.flushes += 1
        if self.flush_failures > 0:
            self.flush_failures -= 1
            raise LaunchwrightError("observe.log.send", "fake: the flush failed")

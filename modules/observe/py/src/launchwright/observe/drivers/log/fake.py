"""The ``fake`` log driver: keeps every line in memory, for tests."""

from __future__ import annotations

from typing import Any

from launchwright.kernel import BaseDriver, Stamp
from launchwright.observe.drivers.log.contract import (
    SPEC_VERSION,
    LogLine,
    LogRecord,
    driver_stamp,
    to_line,
)


class FakeLogDriver(BaseDriver):
    """Keeps every line after redaction in ``lines``. ``flushes`` counts the ``flush`` calls."""

    def __init__(self, cfg: dict[str, Any] | None = None, *, stamp: Stamp | None = None) -> None:
        super().__init__("fake", SPEC_VERSION, [])
        self.lines: list[LogLine] = []
        self.flushes = 0
        self._stamp = driver_stamp(stamp)

    def write(self, record: LogRecord) -> None:
        self.lines.append(to_line(record, self._stamp))

    def flush(self) -> None:
        self.flushes += 1

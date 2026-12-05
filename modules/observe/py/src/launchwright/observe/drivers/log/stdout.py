"""The ``stdout`` log driver: one JSON object per line."""

from __future__ import annotations

import json
import sys
from collections.abc import Callable
from typing import Any

from launchwright.kernel import BaseDriver, Stamp
from launchwright.observe.drivers.log.contract import SPEC_VERSION, LogRecord, driver_stamp, to_line


def _stdout(line: str) -> None:
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


class StdoutLogDriver(BaseDriver):
    """Writes ``level``, ``time``, ``msg``, ``version``, ``release``, then the redacted fields, as
    one JSON line.

    It has no config keys. ``write`` replaces stdout, for tests.
    """

    def __init__(
        self,
        cfg: dict[str, Any] | None = None,
        *,
        write: Callable[[str], None] | None = None,
        stamp: Stamp | None = None,
    ) -> None:
        super().__init__("stdout", SPEC_VERSION, [])
        self._out = write or _stdout
        self._stamp = driver_stamp(stamp)

    def write(self, record: LogRecord) -> None:
        line = to_line(record, self._stamp)
        out: dict[str, Any] = {"level": line.level, "time": line.time, "msg": line.msg}
        for k, v in line.fields.items():
            out.setdefault(k, v)
        self._out(json.dumps(out, default=str))

    def flush(self) -> None:
        return None

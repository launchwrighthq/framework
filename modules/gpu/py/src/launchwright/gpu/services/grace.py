"""The grace after a gap of the control loop.

A gap opens a grace of ``placement.resumeGraceSeconds``:

- the wall time between two passes exceeds ``gapSeconds``, or the wall clock moved that much
  more than the monotonic clock (a suspend stops the monotonic clock);
- at the first pass, the newest beat of the live hosts is older than ``gapSeconds`` (control or
  the broker was away);
- ``hold_until(at)`` of a project hook.

Inside the grace, a pass releases, drains and reaps nothing. One gap opens one grace, and a
grace of 0 opens none."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from datetime import datetime, timedelta

log = logging.getLogger("launchwright.gpu.control")


class ResumeGrace:
    def __init__(
        self,
        grace_seconds: float,
        gap_seconds: float,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self.grace_seconds = grace_seconds
        self.gap_seconds = gap_seconds
        self.monotonic = monotonic
        #: The end of the grace in force, or None.
        self.until: datetime | None = None
        self._last: tuple[datetime, float] | None = None

    @property
    def first(self) -> bool:
        """True before the first ``check``."""
        return self._last is None

    def hold_until(self, at: datetime) -> None:
        """Hold the reapers until ``at``, or longer when a grace in force ends later."""
        self.until = at if self.until is None else max(self.until, at)

    def _gap(self, now: datetime, mono: float, newest_beat: datetime | None) -> bool:
        if self._last is None:
            if newest_beat is None:
                return False
            return (now - newest_beat).total_seconds() > self.gap_seconds
        wall = (now - self._last[0]).total_seconds()
        return wall > self.gap_seconds or wall - (mono - self._last[1]) > self.gap_seconds

    def check(self, now: datetime, newest_beat: datetime | None = None) -> datetime | None:
        """The end of the grace that holds this pass, or None. ``newest_beat`` counts only at
        the first check."""
        mono = self.monotonic()
        if self._gap(now, mono, newest_beat) and self.grace_seconds > 0:
            end = now + timedelta(seconds=self.grace_seconds)
            self.hold_until(end)
            log.warning("gpu.control.grace", extra={"until": end.isoformat()})
        self._last = (now, mono)
        if self.until is not None and now >= self.until:
            self.until = None
        return self.until

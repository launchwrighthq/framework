"""The log budget. TS twin: ``services/budget.mts``."""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass

from launchwright.kernel import Clock, LaunchwrightError, SystemClock
from launchwright.observe.drivers.log.contract import LogDriver, LogRecord
from launchwright.observe.services.redact import redact_text

SWEEP_AT = 1000
"""Above this many open windows, ``write`` drops the windows that ended without suppressed
lines."""


@dataclass
class _Window:
    start: float
    count: int = 0
    suppressed: int = 0


class BudgetLogDriver:
    """A log driver that passes at most ``per_key`` lines per key in each window of
    ``window_ms`` to ``inner``. Python has no timer: the summary line of a window goes out at the
    next line of its key after the window, or at ``flush``."""

    def __init__(
        self,
        inner: LogDriver,
        per_key: int,
        window_ms: int,
        *,
        key: Callable[[LogRecord], str] | None = None,
        clock: Clock | None = None,
    ) -> None:
        self.inner = inner
        self.name = inner.name
        self.spec_version = inner.spec_version
        self.capabilities = inner.capabilities
        self.per_key = per_key
        self.window = window_ms / 1000
        self._key = key or (lambda record: record.msg)
        self._clock = clock or SystemClock()
        self._windows: dict[str, _Window] = {}
        self._lock = threading.Lock()

    def supports(self, cap: str) -> bool:
        return self.inner.supports(cap)

    def write(self, record: LogRecord) -> None:
        key = self._key(record)
        now = self._clock.timestamp()
        with self._lock:
            w = self._windows.get(key)
            if w is not None and now - w.start >= self.window:
                del self._windows[key]
                self._summarize(key, w)
                w = None
            if w is None:
                if len(self._windows) >= SWEEP_AT:
                    self._sweep(now)
                w = self._windows[key] = _Window(start=now)
            if w.count >= self.per_key:
                w.suppressed += 1
                return
            w.count += 1
        self.inner.write(record)

    def flush(self) -> None:
        """Write a summary of each key with suppressed lines so far, then flush ``inner``."""
        with self._lock:
            for key, w in self._windows.items():
                self._summarize(key, w)
        self.inner.flush()

    def _summarize(self, key: str, w: _Window) -> None:
        if w.suppressed == 0:
            return
        n, w.suppressed = w.suppressed, 0
        self.inner.write(
            LogRecord(
                level="warn",
                msg=f"{key} suppressed {n} lines",
                fields={"budgetKey": redact_text(key), "suppressed": n},
            )
        )

    def _sweep(self, now: float) -> None:
        for key in [
            k
            for k, w in self._windows.items()
            if w.suppressed == 0 and now - w.start >= self.window
        ]:
            del self._windows[key]


def log_budget(
    driver: LogDriver,
    per_key: int,
    window_ms: int,
    *,
    key: Callable[[LogRecord], str] | None = None,
    clock: Clock | None = None,
) -> BudgetLogDriver:
    """Wrap ``driver`` with a budget: at most ``per_key`` lines per key in each window of
    ``window_ms``. The default key is the message. A later line of the key in the window is
    dropped, and one ``warn`` line ``"<key> suppressed <n> lines"`` counts the dropped lines."""
    if per_key < 1 or window_ms < 1:
        raise LaunchwrightError(
            "observe.budget.invalid",
            "log_budget needs a positive integer per_key and window_ms",
            context={"per_key": per_key, "window_ms": window_ms},
        )
    return BudgetLogDriver(driver, per_key, window_ms, key=key, clock=clock)

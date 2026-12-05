"""A bounded queue of log lines that one daemon thread sends in batches."""

from __future__ import annotations

import json
import sys
import threading
from collections import deque
from collections.abc import Callable

from launchwright.kernel import Clock, LaunchwrightError, SystemClock
from launchwright.observe.drivers.log.contract import LogLine

#: The lines that wait for a send. A full queue drops the oldest line.
DEFAULT_MAX_LINES = 10_000

#: Seconds that ``flush()`` waits for the queue to empty, as at shutdown.
FLUSH_DEADLINE_S = 5.0


class LineBatch:
    """``push()`` puts a line in a bounded queue and returns. One daemon thread sends a batch when
    the queue holds ``size`` lines, ``flush_ms`` after the first waiting line, or on ``flush()``.

    A full queue drops the oldest line and adds 1 to ``dropped``. A failed send that no
    ``flush()`` waits for goes to stderr. ``flush()`` raises the first failure of the sends it
    waited for. ``clock`` measures the age of the first line.
    """

    def __init__(
        self,
        send: Callable[[list[LogLine]], None],
        size: int,
        flush_ms: int,
        clock: Clock | None = None,
        *,
        driver: str = "batch",
        max_lines: int = DEFAULT_MAX_LINES,
    ) -> None:
        self._send = send
        self._clock: Clock = clock or SystemClock()
        self._size = size
        self._flush_ms = flush_ms
        self._driver = driver
        self._lines: deque[LogLine] = deque()
        self._max_lines = max_lines
        self._first = 0.0
        self._cond = threading.Condition()
        self._busy = False
        self._flushes = 0
        self._failures: list[Exception] = []
        self._thread: threading.Thread | None = None
        self.dropped = 0

    @property
    def pending(self) -> int:
        """The lines that wait for a send."""
        with self._cond:
            return len(self._lines)

    def push(self, line: LogLine) -> None:
        with self._cond:
            if not self._lines:
                self._first = self._clock.timestamp()
            if len(self._lines) >= self._max_lines:
                self._lines.popleft()
                self.dropped += 1
            self._lines.append(line)
            self._start()
            if self._ready():
                self._cond.notify_all()

    def flush(self, deadline_s: float = FLUSH_DEADLINE_S) -> None:
        """Wait until every waiting line is sent, for ``deadline_s`` at most."""
        with self._cond:
            self._flushes += 1
            self._cond.notify_all()
            try:
                done = self._cond.wait_for(self._idle, deadline_s)
            finally:
                self._flushes -= 1
            failures, self._failures = self._failures, []
            left = len(self._lines)
        if failures:
            raise failures[0]
        if not done:
            raise LaunchwrightError(
                "observe.log.flush",
                f"{self._driver}: {left} lines not sent after {deadline_s} s",
                context={"driver": self._driver, "lines": left},
            )

    def _idle(self) -> bool:
        return not self._lines and not self._busy

    def _ready(self) -> bool:
        if not self._lines:
            return False
        if self._flushes > 0 or len(self._lines) >= self._size:
            return True
        age_ms = (self._clock.timestamp() - self._first) * 1000
        return self._flush_ms > 0 and age_ms >= self._flush_ms

    def _start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(
                target=self._run, name=f"observe-{self._driver}", daemon=True
            )
            self._thread.start()

    def _run(self) -> None:
        while True:
            with self._cond:
                while not self._ready():
                    wait = self._flush_ms / 1000 if self._lines and self._flush_ms > 0 else None
                    self._cond.wait(wait)
                count = min(self._size, len(self._lines))
                lines = [self._lines.popleft() for _ in range(count)]
                if self._lines:
                    self._first = self._clock.timestamp()
                self._busy = True
            self._send_one(lines)

    def _send_one(self, lines: list[LogLine]) -> None:
        failure: Exception | None = None
        try:
            self._send(lines)
        except Exception as error:  # noqa: BLE001 - a flush raises it, else stderr names it
            failure = error
        with self._cond:
            self._busy = False
            if failure is not None and self._flushes > 0:
                self._failures.append(failure)
                failure = None
            self._cond.notify_all()
        if failure is not None:
            self._report(failure)

    def _report(self, error: Exception) -> None:
        line = {
            "level": "error",
            "time": self._clock.now().isoformat(),
            "msg": f"{self._driver}: send failed",
            "error": str(error),
        }
        sys.stderr.write(json.dumps(line) + "\n")

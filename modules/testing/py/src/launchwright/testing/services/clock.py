"""A fake ``Clock`` for tests. Time moves only when the test moves it."""

from __future__ import annotations

import asyncio
import heapq
from datetime import UTC, datetime

from launchwright.kernel import Clock, LaunchwrightError

DEFAULT_START = "2026-01-01T00:00:00Z"
SETTLE_STEPS = 10


def _parse(iso: str) -> float:
    moment = datetime.fromisoformat(iso)
    return (moment if moment.tzinfo else moment.replace(tzinfo=UTC)).timestamp()


class FakeClock(Clock):
    """A clock that starts at ``start`` and moves on ``advance`` and ``set``.

    ``sleep`` returns when the clock passes its deadline. After each wake, the clock yields to the
    event loop ``SETTLE_STEPS`` times, so the woken task runs to its next wait.
    """

    def __init__(self, start: str = DEFAULT_START) -> None:
        self._now = _parse(start)
        self._sleepers: list[tuple[float, int, asyncio.Future[None]]] = []
        self._order = 0

    def now(self) -> datetime:
        return datetime.fromtimestamp(self._now, UTC)

    def timestamp(self) -> float:
        return self._now

    async def sleep(self, seconds: float) -> None:
        if seconds <= 0:
            await asyncio.sleep(0)
            return
        wake: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        heapq.heappush(self._sleepers, (self._now + seconds, self._order, wake))
        self._order += 1
        await wake

    async def advance(self, seconds: float) -> None:
        """Move the clock forward and wake each sleep on the way, in deadline order."""
        target = self._now + seconds
        await self._wake_until(target)
        self._now = target

    def step(self, seconds: float) -> None:
        """Move the clock forward in sync code. A due sleep wakes on ``advance`` or ``run_due``."""
        if seconds < 0:
            raise LaunchwrightError(
                "testing.clock",
                f"step({seconds}) moves the clock back. Give 0 or more seconds, or use set().",
            )
        self._now += seconds

    def set(self, iso: str) -> None:
        """Move the clock to ``iso``. The sleeps that are due wake on ``run_due``."""
        self._now = _parse(iso)

    async def run_due(self) -> None:
        """Wake each sleep whose deadline the clock has passed."""
        await self._wake_until(self._now)

    async def _wake_until(self, limit: float) -> None:
        await self._settle()
        while self._sleepers and self._sleepers[0][0] <= limit:
            deadline, _, wake = heapq.heappop(self._sleepers)
            self._now = max(self._now, deadline)
            if not wake.done():
                wake.set_result(None)
            await self._settle()

    @staticmethod
    async def _settle() -> None:
        for _ in range(SETTLE_STEPS):
            await asyncio.sleep(0)

"""The ``fake`` rate store: a memory store that records calls and can simulate an outage."""

from dataclasses import dataclass

from launchwright.ratelimit.drivers.store.memory import MemoryRateStoreDriver
from launchwright.ratelimit.services.algorithm import BucketState, Step, StepResult


@dataclass(frozen=True)
class FakeRateCall:
    op: str
    key: str


class FakeRateStoreDriver(MemoryRateStoreDriver):
    """Set ``down = True`` and every call raises, so a test sees the ``onStoreError`` rule."""

    def __init__(self) -> None:
        super().__init__("fake")
        self.calls: list[FakeRateCall] = []
        self.down = False

    async def take(self, key: str, s: Step, now: int) -> StepResult:
        self._record("take", key)
        return await super().take(key, s, now)

    async def peek(self, key: str, s: Step, now: int) -> BucketState | None:
        self._record("peek", key)
        return await super().peek(key, s, now)

    async def reset(self, key: str) -> None:
        self._record("reset", key)
        await super().reset(key)

    def _record(self, op: str, key: str) -> None:
        self.calls.append(FakeRateCall(op, key))
        if self.down:
            raise ConnectionError("fake rate store is down")

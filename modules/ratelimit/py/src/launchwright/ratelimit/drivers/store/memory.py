"""The ``memory`` rate store: buckets in process memory. One process only."""

from dataclasses import dataclass

from launchwright.kernel import BaseDriver
from launchwright.ratelimit.drivers.store.contract import (
    FIXED_WINDOW,
    RATE_STORE_SPEC_VERSION,
    SLIDING_WINDOW,
    TOKEN_BUCKET,
)
from launchwright.ratelimit.services.algorithm import BucketState, Step, StepResult, keep_ms, step


@dataclass
class _Entry:
    state: BucketState
    expires_at: int


class MemoryRateStoreDriver(BaseDriver):
    """Buckets in a dict. A bucket goes after its keep time."""

    def __init__(self, name: str = "memory") -> None:
        super().__init__(
            name, RATE_STORE_SPEC_VERSION, [FIXED_WINDOW, SLIDING_WINDOW, TOKEN_BUCKET]
        )
        self._buckets: dict[str, _Entry] = {}

    async def take(self, key: str, s: Step, now: int) -> StepResult:
        result = step(s, self._live(key, now), now)
        self._buckets[key] = _Entry(result.state, now + keep_ms(s, now))
        if len(self._buckets) > 10_000:
            self._sweep(now)
        return result

    async def peek(self, key: str, s: Step, now: int) -> BucketState | None:
        return self._live(key, now)

    async def reset(self, key: str) -> None:
        self._buckets.pop(key, None)

    async def close(self) -> None:
        self._buckets.clear()

    def _live(self, key: str, now: int) -> BucketState | None:
        entry = self._buckets.get(key)
        if entry is None:
            return None
        if entry.expires_at <= now:
            del self._buckets[key]
            return None
        return entry.state

    def _sweep(self, now: int) -> None:
        for key in [k for k, e in self._buckets.items() if e.expires_at <= now]:
            del self._buckets[key]

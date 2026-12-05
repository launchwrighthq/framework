"""The ``fake`` cache driver for tests."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from launchwright.cache.drivers.cache.contract import CACHE_SPEC_VERSION, STORE
from launchwright.cache.drivers.cache.memory import MemoryCacheDriver
from launchwright.cache.services.clock import system_ms
from launchwright.kernel import BaseDriver, LaunchwrightError


@dataclass(frozen=True)
class FakeCacheCall:
    """One call that the fake driver received."""

    op: str
    key: str


class FakeCacheDriver(BaseDriver):
    """Keeps values in memory and records each call in ``calls``.

    While ``down`` is True, every call raises ``cache.unavailable``, as a cache outage does.
    """

    def __init__(self, now: Callable[[], float] = system_ms) -> None:
        super().__init__("fake", CACHE_SPEC_VERSION, [STORE])
        self.calls: list[FakeCacheCall] = []
        self.down = False
        self._store = MemoryCacheDriver(now=now)

    async def get(self, key: str, default: Any = None) -> Any:
        self._record("get", key)
        return await self._store.get(key, default)

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        self._record("set", key)
        await self._store.set(key, value, ttl_ms)

    async def delete(self, key: str) -> None:
        self._record("delete", key)
        await self._store.delete(key)

    async def delete_prefix(self, prefix: str) -> None:
        self._record("delete_prefix", prefix)
        await self._store.delete_prefix(prefix)

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        self._record("incr", key)
        return await self._store.incr(key, by, ttl_ms)

    async def close(self) -> None:
        return None

    def _record(self, op: str, key: str) -> None:
        self.calls.append(FakeCacheCall(op, key))
        if self.down:
            raise LaunchwrightError(
                "cache.unavailable",
                f"the fake cache is down ({op})",
                context={"driver": "fake", "op": op},
            )

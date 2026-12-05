"""The outage guard: a cache outage gives a miss and a throttled warning, never an error."""

import logging
from collections.abc import Callable
from typing import Any

from launchwright.cache.drivers.cache.contract import CacheDriver
from launchwright.cache.services.clock import system_ms
from launchwright.kernel import LaunchwrightError


class GuardedCacheDriver:
    """Wraps a cache driver.

    On an outage, get returns the default, set, delete and delete_prefix return, and incr
    returns None. It logs one warning per ``warn_interval_ms`` at most, with the count of
    failures that it did not log. A ``cache.invalid`` error is a caller bug, so it still raises.
    """

    def __init__(
        self,
        inner: CacheDriver,
        logger: logging.Logger,
        *,
        warn_interval_ms: int = 60_000,
        now: Callable[[], float] = system_ms,
    ) -> None:
        self.inner = inner
        self._logger = logger
        self._interval = warn_interval_ms
        self._now = now
        self._last_warn: float | None = None
        self._skipped = 0

    @property
    def name(self) -> str:
        return self.inner.name

    @property
    def spec_version(self) -> str:
        return self.inner.spec_version

    @property
    def capabilities(self) -> frozenset[str]:
        return self.inner.capabilities

    def supports(self, cap: str) -> bool:
        return self.inner.supports(cap)

    async def get(self, key: str, default: Any = None) -> Any:
        try:
            return await self.inner.get(key, default)
        except Exception as error:  # noqa: BLE001 - an outage of any kind is a miss
            self._outage("get", error)
            return default

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        try:
            await self.inner.set(key, value, ttl_ms)
        except Exception as error:  # noqa: BLE001 - an outage of any kind is a miss
            self._outage("set", error)

    async def delete(self, key: str) -> None:
        try:
            await self.inner.delete(key)
        except Exception as error:  # noqa: BLE001 - an outage of any kind is a miss
            self._outage("delete", error)

    async def delete_prefix(self, prefix: str) -> None:
        try:
            await self.inner.delete_prefix(prefix)
        except Exception as error:  # noqa: BLE001 - an outage of any kind is a miss
            self._outage("delete_prefix", error)

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        try:
            return await self.inner.incr(key, by, ttl_ms)
        except Exception as error:  # noqa: BLE001 - an outage of any kind is a miss
            self._outage("incr", error)
            return None

    async def close(self) -> None:
        await self.inner.close()

    def _outage(self, op: str, error: Exception) -> None:
        """Re-raise a caller bug. Otherwise warn when the interval has passed since the last one."""
        if isinstance(error, LaunchwrightError) and error.code == "cache.invalid":
            raise error
        now = self._now()
        if self._last_warn is not None and now - self._last_warn < self._interval:
            self._skipped += 1
            return
        self._logger.warning(
            "cache unavailable, serving a miss",
            extra={
                "driver": self.inner.name,
                "op": op,
                "code": error.code if isinstance(error, LaunchwrightError) else "cache.unavailable",
                "error": str(error),
                "skipped": self._skipped,
            },
        )
        self._last_warn = now
        self._skipped = 0

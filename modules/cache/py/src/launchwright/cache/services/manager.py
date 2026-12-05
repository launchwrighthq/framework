"""The cache manager: guarded drivers and ``wrap`` with single flight."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Mapping
from typing import Any, ClassVar, cast

from launchwright.cache.drivers.cache.contract import CacheDriver
from launchwright.cache.drivers.cache.database import DatabaseCacheDriver
from launchwright.cache.drivers.cache.fake import FakeCacheDriver
from launchwright.cache.drivers.cache.memory import MemoryCacheDriver
from launchwright.cache.drivers.cache.none import NoneCacheDriver
from launchwright.cache.drivers.cache.redis import RedisCacheDriver
from launchwright.cache.services.guard import GuardedCacheDriver
from launchwright.cache.settings import CacheSettings
from launchwright.kernel import DriverFactory, LaunchwrightError, Manager

_MISS: Any = object()


class CacheManager(Manager[CacheDriver]):
    """``driver()`` returns a guarded driver: an outage gives a miss, never an error.

    The get, set, delete, delete_prefix, incr and wrap methods use the default driver.
    """

    kind: ClassVar[str] = "cache"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "redis": lambda cfg: RedisCacheDriver(cfg),
        "memory": lambda cfg: MemoryCacheDriver(cfg),
        "none": lambda cfg: NoneCacheDriver(),
        "fake": lambda cfg: FakeCacheDriver(),
        "database": lambda cfg: DatabaseCacheDriver(cfg),
    }

    def __init__(
        self,
        config: CacheSettings | Mapping[str, Any],
        logger: logging.Logger | None = None,
        *,
        now: Callable[[], float] | None = None,
    ) -> None:
        settings = (
            config if isinstance(config, CacheSettings) else CacheSettings.model_validate(config)
        )
        super().__init__(settings)
        self.settings = settings
        self._logger = logger or logging.getLogger("launchwright.cache")
        self._now = now
        self._guards: dict[str, GuardedCacheDriver] = {}
        self._inflight: dict[tuple[str, str], asyncio.Future[Any]] = {}

    def driver(self, name: str | None = None) -> CacheDriver:
        """Return the guarded driver of ``name``, or of the default driver."""
        name = name or self.config.default
        raw = super().driver(name)
        known = self._guards.get(name)
        if known is not None and known.inner is raw:
            return cast(CacheDriver, known)
        options: dict[str, Any] = {"warn_interval_ms": self.settings.warn_interval_ms}
        if self._now is not None:
            options["now"] = self._now
        guarded = GuardedCacheDriver(raw, self._logger, **options)
        self._guards[name] = guarded
        return cast(CacheDriver, guarded)

    async def get(self, key: str, default: Any = None) -> Any:
        return await self.driver().get(key, default)

    async def set(self, key: str, value: Any, ttl_ms: int | None = None) -> None:
        await self.driver().set(key, value, ttl_ms)

    async def delete(self, key: str) -> None:
        await self.driver().delete(key)

    async def delete_prefix(self, prefix: str) -> None:
        await self.driver().delete_prefix(prefix)

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        return await self.driver().incr(key, by, ttl_ms)

    async def wrap[T](self, key: str, ttl_ms: int, fn: Callable[[], Awaitable[T]]) -> T:
        """Return the cached value of ``key``. On a miss, run ``fn`` and store its result.

        Concurrent calls for one key in this process share one run of ``fn`` (single flight).
        An error of ``fn`` reaches every waiting caller and is not cached. On an outage,
        ``fn`` runs and its result comes back without an error.
        """
        ident = (self.config.default, key)
        future = self._inflight.get(ident)
        if future is None:
            future = asyncio.ensure_future(self._fill(self.driver(), key, ttl_ms, fn))
            self._inflight[ident] = future

            def clear(done: asyncio.Future[Any]) -> None:
                if self._inflight.get(ident) is done:
                    del self._inflight[ident]

            future.add_done_callback(clear)
        return cast(T, await asyncio.shield(future))

    @staticmethod
    async def _fill[T](
        driver: CacheDriver, key: str, ttl_ms: int, fn: Callable[[], Awaitable[T]]
    ) -> T:
        hit = await driver.get(key, _MISS)
        if hit is not _MISS:
            return cast(T, hit)
        value = await fn()
        await driver.set(key, value, ttl_ms)
        return value

    async def close(self) -> None:
        """Close every driver that this manager built."""
        errors: list[Exception] = []
        for guarded in self._guards.values():
            try:
                await guarded.close()
            except Exception as error:  # noqa: BLE001 - collected and raised below
                errors.append(error)
        self._guards.clear()
        if errors:
            raise LaunchwrightError(
                "cache.close",
                "cannot close the cache drivers: " + "; ".join(str(e) for e in errors),
            ) from (errors[0] if len(errors) == 1 else ExceptionGroup("close", errors))

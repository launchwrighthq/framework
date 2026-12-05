"""The dishka provider of launchwright-cache."""

import logging
from collections.abc import AsyncIterator, Mapping
from typing import Any

from dishka import Scope, provide
from launchwright.cache.services.manager import CacheManager
from launchwright.cache.settings import CacheSettings
from launchwright.kernel import Provider, Settings


def cache_settings(settings: Settings) -> CacheSettings:
    """Section ``cache``, with the ``database`` driver config filled from section ``db``.

    The TS ``database`` driver uses the ``DB`` binding, so the shared config often has no
    ``cache.drivers.database.url``. Python then takes ``db.url`` and the table map name of
    ``cache.entries`` from ``db.tables``.
    """
    cache = settings.section("cache", CacheSettings)
    if cache.default != "database" and "database" not in cache.drivers:
        return cache
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    database = dict(cache.drivers.get("database", {}))
    if "url" not in database and isinstance(db.get("url"), str):
        database["url"] = db["url"]
    table = ((db.get("tables") or {}).get("cache") or {}).get("entries")
    if "table" not in database and isinstance(table, str):
        database["table"] = table
    return cache.model_copy(update={"drivers": {**cache.drivers, "database": database}})


class CacheProvider(Provider):
    """Provides the ``CacheManager`` at APP scope and closes it with the container."""

    name = "cache"
    section = "cache"
    settings_model = CacheSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        # Builds every configured driver, so a missing key fails before the first call.
        # No driver connects at build time, so this manager needs no close.
        CacheManager(cache_settings(settings)).check_drivers()

    @provide
    async def manager(
        self, settings: Settings, logger: logging.Logger
    ) -> AsyncIterator[CacheManager]:
        manager = CacheManager(cache_settings(settings), logger.getChild("cache"))
        yield manager
        await manager.close()

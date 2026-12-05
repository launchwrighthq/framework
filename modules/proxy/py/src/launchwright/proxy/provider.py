"""The dishka provider of launchwright-proxy."""

import logging
from collections.abc import AsyncIterator, Mapping
from typing import Any

from dishka import AsyncContainer, Scope, provide
from dishka.exceptions import NoFactoryError
from launchwright.kernel import (
    BootError,
    Clock,
    EventBus,
    Provider,
    Settings,
    SystemClock,
    optional_import,
)
from launchwright.proxy.services.breaker import (
    BreakerStore,
    CacheBreakerStore,
    DeferredBreakerStore,
)
from launchwright.proxy.services.claim import ClaimFilter, default_claim_filter
from launchwright.proxy.services.pool import ProxyPool
from launchwright.proxy.services.profiles import ProxyProfiles
from launchwright.proxy.settings import ProxySettings
from launchwright.proxy.tables import tables_from_settings
from launchwright.secrets import SealedBox, SecretsSettings, build_sealed_box
from sqlalchemy.ext.asyncio import AsyncEngine


def _cache_breaker_store(container: AsyncContainer) -> DeferredBreakerStore:
    """A breaker store that finds the cache at the first breaker call. It is a ``CacheBreakerStore``
    on the default cache driver when ``launchwright-cache`` is installed and provided and its
    driver keeps values, else a ``MemoryBreakerStore``. The lookup waits for the first call
    because a dishka factory cannot ask its own container for another type."""

    async def resolve() -> BreakerStore | None:
        cache = optional_import("launchwright.cache")
        if cache is None:
            return None
        try:
            manager: Any = await container.get(cache.CacheManager)
        except NoFactoryError:
            return None
        return CacheBreakerStore(manager) if manager.driver().supports("store") else None

    return DeferredBreakerStore(resolve)


class ProxyModuleProvider(Provider):
    """Provides the ``ProxyPool`` at APP scope, on tables ``proxy.exits``, ``proxy.assignments``
    and ``proxy.bans`` with each proxy secret sealed by the ``secrets`` sealed box.

    The name is not ``ProxyProvider``: that is the driver kind. Boot builds every profile, so a
    bad field fails boot with its key. When ``launchwright-cache`` is installed and provided, the
    breaker state lives in the cache, under the keys that TS uses. Python never migrates the
    tables and has no ``proxy.sync`` schedule: the TS side owns both. ``ClaimFilter`` is
    ``default_claim_filter``; a project provider after this one in the list provides its own.
    """

    name = "proxy"
    requires = ("db", "secrets")
    section = "proxy"
    settings_model = ProxySettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        section = settings.section("proxy", ProxySettings)
        secrets = settings.get("secrets") or {}
        if not isinstance(secrets, Mapping) or secrets.get("sealed") is None:
            raise BootError(
                "proxy.boot",
                'key "secrets.sealed.key" is not set, and the proxy pool seals each proxy secret '
                "with the secrets sealed box",
                module="proxy",
                key="secrets.sealed.key",
                env_file=settings.env_file,
            )
        # The secrets provider builds the box at boot only in a process that holds a sealing key.
        # The pool always seals, so a missing or bad key fails here with ``secrets.sealed.key``.
        build_sealed_box(settings.section("secrets", SecretsSettings))
        # Builds every driver once, so a missing field fails before the first call. No driver
        # opens a client at build time, so these profiles need no close.
        ProxyProfiles(section.profiles, SystemClock().now).check(settings.env_file)

    @provide
    def claim_filter(self) -> ClaimFilter:
        return default_claim_filter

    @provide
    async def pool(
        self,
        section: ProxySettings,
        settings: Settings,
        engine: AsyncEngine,
        box: SealedBox,
        clock: Clock,
        logger: logging.Logger,
        container: AsyncContainer,
        claim_filter: ClaimFilter,
        events: EventBus,
    ) -> AsyncIterator[ProxyPool]:
        db = settings.get("db") or {}
        pool = ProxyPool(
            section,
            engine=engine,
            box=box,
            tables=tables_from_settings(db if isinstance(db, Mapping) else {}),
            clock=clock,
            logger=logger.getChild("proxy"),
            breaker_store=_cache_breaker_store(container),
            claim_filter=claim_filter,
            events=events,
        )
        yield pool
        await pool.aclose()

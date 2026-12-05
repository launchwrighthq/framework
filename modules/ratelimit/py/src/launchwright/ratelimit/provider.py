"""The dishka provider of launchwright-ratelimit."""

import importlib
import logging
from collections.abc import AsyncIterator, Mapping
from typing import Any

from dishka import Scope, provide
from launchwright.kernel import BootContext, BootError, Clock, Provider, Settings, optional_import
from launchwright.ratelimit.services.limiter import RateLimiter
from launchwright.ratelimit.services.quota_plan import Quotas, QuotaTables
from launchwright.ratelimit.services.stores import RateStoreManager
from launchwright.ratelimit.settings import ConfigLimit, RatelimitSettings, store_default
from sqlalchemy.ext.asyncio import AsyncEngine


def ratelimit_settings(settings: Settings, *, has_db: bool = False) -> RatelimitSettings:
    """Section ``ratelimit`` with ``store`` set (``store_default``), and the ``database`` store
    filled from section ``db``.

    ``has_db`` is true when the ``db`` provider is bound. The TS ``database`` store uses the ``DB``
    binding, so the shared config often has no ``ratelimit.drivers.database.url``. Python then
    takes ``db.url`` and the table map name of ``ratelimit.buckets`` from ``db.tables``.
    """
    section = settings.section("ratelimit", RatelimitSettings)
    rl = section.model_copy(update={"store": store_default(section, has_db=has_db)})
    if not uses_database(rl):
        return rl
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    database = dict(rl.drivers.get("database", {}))
    if "url" not in database and isinstance(db.get("url"), str):
        database["url"] = db["url"]
    table = ((db.get("tables") or {}).get("ratelimit") or {}).get("buckets")
    if "table" not in database and isinstance(table, str):
        database["table"] = table
    return rl.model_copy(update={"drivers": {**rl.drivers, "database": database}})


def uses_database(rl: RatelimitSettings) -> bool:
    """True when the default store or a policy store is ``database``."""
    return rl.store == "database" or any(p.store == "database" for p in rl.policies.values())


def uses_quotas(rl: RatelimitSettings) -> bool:
    """True when section ``ratelimit.quotas`` holds a quota."""
    return bool(rl.quotas)


def quota_tables(settings: Settings) -> QuotaTables:
    """The quota table names and ``queue.effects``, from the table map ``db.tables``."""
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    tables: Mapping[str, Any] = db.get("tables") or {}
    names = tables.get("ratelimit") or {}
    queue = tables.get("queue") or {}
    default = QuotaTables()
    return QuotaTables(
        windows=str(names.get("quota_windows", default.windows)),
        reservations=str(names.get("reservations", default.reservations)),
        effects=str(queue.get("effects", default.effects)),
    )


def _check(rl: RatelimitSettings) -> None:
    manager = RateStoreManager({"default": rl.store, "drivers": rl.drivers})
    try:
        manager.check_drivers()
    except BootError as error:
        # The kernel manager names ``ratelimit.default``; the key of the default store is
        # ``ratelimit.store``, as in TS.
        if error.key != "ratelimit.default":
            raise
        raise BootError(
            error.code,
            error.reason.replace("ratelimit.default", "ratelimit.store"),
            module="ratelimit",
            key="ratelimit.store",
            context=error.context,
        ) from error
    for name, p in rl.policies.items():
        store = p.store or rl.store
        try:
            driver = manager.driver(store)
        except Exception as error:
            raise BootError(
                "ratelimit.boot",
                f'policy "{name}" names store "{store}", which cannot be built',
                module="ratelimit",
                key=f"ratelimit.policies.{name}.store",
            ) from error
        if not driver.supports(p.algorithm):
            raise BootError(
                "ratelimit.boot",
                f'store "{store}" cannot run {p.algorithm}',
                module="ratelimit",
                key=f"ratelimit.policies.{name}.algorithm",
            )


def _config_quota(rl: RatelimitSettings) -> str | None:
    """The name of the first quota whose limit is a config key, or None."""
    return next((n for n, q in rl.quotas.items() if isinstance(q.limit, ConfigLimit)), None)


def _config_installed() -> bool:
    return optional_import("launchwright.config") is not None


class RatelimitProvider(Provider):
    """Provides the ``RateLimiter`` and ``Quotas`` at APP scope. Closes the stores at the end.

    A quota with a config limit makes ``Quotas`` read the ``ConfigReader`` of the ``config``
    module, as the TS provider binds ``DYNAMIC_CONFIG``. The container then fails to build when
    no provider gives the ``ConfigReader``.
    """

    name = "ratelimit"
    section = "ratelimit"
    settings_model = RatelimitSettings
    scope = Scope.APP
    _has_db = False

    def register(self, app: BootContext) -> None:
        # The default store is ``database`` when the ``db`` provider gives the engine.
        self._has_db = app.has(AsyncEngine)

    def boot(self, settings: Settings) -> None:
        # Builds every store and checks each policy's store and algorithm. No store connects here.
        rl = ratelimit_settings(settings, has_db=self._has_db)
        _check(rl)
        name = _config_quota(rl)
        if name is None or getattr(self, "_config_quotas", False):
            return
        if not _config_installed():
            raise BootError(
                "ratelimit.boot",
                "needs the config module (launchwright-config), which is not installed",
                module="ratelimit",
                key=f"ratelimit.quotas.{name}.limit",
            )
        quota_config = importlib.import_module("launchwright.ratelimit.services.quota_config")
        # Replaces the ``quotas`` factory below.
        self.provide(quota_config.config_quotas, provides=Quotas)
        self._config_quotas = True

    @provide
    async def limiter(
        self, settings: Settings, logger: logging.Logger
    ) -> AsyncIterator[RateLimiter]:
        rl = ratelimit_settings(settings, has_db=self._has_db)
        stores = RateStoreManager({"default": rl.store, "drivers": rl.drivers})
        yield RateLimiter(rl, stores, logger.getChild("ratelimit"))
        await stores.close()

    @provide
    def quotas(self, settings: Settings, clock: Clock) -> Quotas:
        return Quotas(
            ratelimit_settings(settings, has_db=self._has_db),
            clock=clock,
            tables=quota_tables(settings),
        )

"""The dishka provider of launchwright-queue."""

from collections.abc import Mapping
from typing import Any

from dishka import Scope, provide
from launchwright.kernel import Clock, Provider, Settings

from .services.manager import QueueManager
from .settings import QueueSettings

WAKE_DRIVERS = ("rabbitmq", "bullmq")
"""The drivers that keep job rows in Postgres and send wake messages through a broker."""


def queue_settings(settings: Settings) -> QueueSettings:
    """Section ``queue``, with each ``postgres``, ``rabbitmq`` and ``bullmq`` entry filled from
    section ``db``.

    The TS ``postgres`` driver uses the ``DB`` binding, so the shared config often has no
    ``url``. Python then takes ``db.url`` and the table map names of ``queue.jobs``,
    ``queue.inbound``, ``queue.effects`` and ``queue.pauses`` from ``db.tables``. An entry of
    driver ``rabbitmq`` or ``bullmq`` (its ``driver`` key, else its name) gets them as ``dbUrl``,
    ``table``, ``inboundTable``, ``effectsTable`` and ``pausesTable``, and the lane map of
    ``queue.lanes`` and ``queue.defaultLane``, so a second entry of the driver gets them too.
    """
    queue = settings.section("queue", QueueSettings)
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    url = db.get("url") if isinstance(db.get("url"), str) else None
    tables: Mapping[str, Any] = (db.get("tables") or {}).get("queue") or {}
    names = {
        "table": tables.get("jobs"),
        "inboundTable": tables.get("inbound"),
        "effectsTable": tables.get("effects"),
        "pausesTable": tables.get("pauses"),
    }
    drivers = {name: dict(cfg) for name, cfg in queue.drivers.items()}
    drivers.setdefault("postgres", {})
    if queue.default in WAKE_DRIVERS:
        drivers.setdefault(queue.default, {})
    for name, cfg in drivers.items():
        chosen = cfg.get("driver")
        source = chosen if isinstance(chosen, str) else name
        if source == "postgres":
            if "url" not in cfg and url is not None:
                cfg["url"] = url
            _fill_tables(cfg, names)
        elif source in WAKE_DRIVERS:
            if "dbUrl" not in cfg and "db_url" not in cfg and url is not None:
                cfg["dbUrl"] = url
            _fill_tables(cfg, names)
            cfg.setdefault("lanes", queue.lanes)
            cfg.setdefault("defaultLane", queue.default_lane)
    if not drivers["postgres"] and queue.default != "postgres":
        del drivers["postgres"]
    return queue.model_copy(update={"drivers": drivers})


def _fill_tables(driver: dict[str, Any], names: Mapping[str, Any]) -> None:
    snake = {
        "table": "table",
        "inboundTable": "inbound_table",
        "effectsTable": "effects_table",
        "pausesTable": "pauses_table",
    }
    for key, name in names.items():
        if key not in driver and snake[key] not in driver and isinstance(name, str):
            driver[key] = name


class QueueProvider(Provider):
    """Provides the ``QueueManager`` at APP scope. Boot builds the configured drivers."""

    name = "queue"
    section = "queue"
    settings_model = QueueSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        # Builds every configured driver, so a missing key fails before the first call.
        QueueManager(queue_settings(settings)).check_drivers()

    @provide
    def manager(self, settings: Settings, clock: Clock) -> QueueManager:
        return QueueManager(queue_settings(settings), clock=clock)

"""The managers of the log drivers, the metrics drivers and the error trackers."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from functools import partial
from typing import Any, ClassVar

from launchwright.kernel import (
    Driver,
    DriverFactory,
    Manager,
    ManagerConfig,
    Stamp,
    Target,
    dev_stamp,
)
from launchwright.observe.drivers.errors.contract import ErrorTracker
from launchwright.observe.drivers.errors.fake import FakeErrorTracker
from launchwright.observe.drivers.errors.none import NoneErrorTracker
from launchwright.observe.drivers.errors.sentry import SentryErrorTracker
from launchwright.observe.drivers.log.contract import LogDriver, LogRecord
from launchwright.observe.drivers.log.datadog import DatadogLogDriver
from launchwright.observe.drivers.log.fake import FakeLogDriver
from launchwright.observe.drivers.log.stdout import StdoutLogDriver
from launchwright.observe.drivers.log.victorialogs import VictoriaLogsDriver
from launchwright.observe.drivers.metrics.contract import MetricsDriver
from launchwright.observe.drivers.metrics.datadog import DatadogMetricsDriver
from launchwright.observe.drivers.metrics.emf import EmfMetricsDriver
from launchwright.observe.drivers.metrics.fake import FakeMetricsDriver
from launchwright.observe.drivers.metrics.log import LogMetricsDriver, LogMetricsSettings
from launchwright.observe.drivers.metrics.none import NoneMetricsDriver
from launchwright.observe.drivers.metrics.otlp import OtlpMetricsDriver
from launchwright.observe.drivers.metrics.victoriametrics import VictoriaMetricsDriver
from launchwright.observe.settings import LogSettings


def _bind_stamp(manager: Manager[Any], names: tuple[str, ...], stamp: Stamp | None) -> Stamp:
    """Give the built-in drivers ``names`` of ``manager`` the stamp. None gives ``dev_stamp()``."""
    bound = stamp if stamp is not None else dev_stamp()
    for name in names:
        driver_class: Callable[..., Any] = type(manager).drivers[name]
        manager.extend(name, partial(driver_class, stamp=bound))
    return bound


UNCONFIGURED_EVENT = "observe.driver.unconfigured"
"""The message of the log line that names a driver that ``without_unconfigured`` left out."""

_OPTIONAL_DRIVERS = frozenset({"victorialogs", "victoriametrics"})


def without_unconfigured(
    config: ManagerConfig | Mapping[str, Any], fallback: str
) -> tuple[ManagerConfig, tuple[str, ...]]:
    """``config`` without each optional driver that has no ``url``, and the names left out.

    An entry is left out when it uses the ``victorialogs`` or the ``victoriametrics`` driver,
    sets ``optional`` to true, and has no ``url`` or an empty one. When ``default`` names such an
    entry, the default becomes ``fallback``. An entry without ``optional`` stays, so a missing
    ``url`` still fails the boot.
    """
    given = config if isinstance(config, ManagerConfig) else ManagerConfig.model_validate(config)
    dropped = tuple(
        name
        for name, entry in given.drivers.items()
        if (entry.get("driver") if isinstance(entry.get("driver"), str) else name)
        in _OPTIONAL_DRIVERS
        and entry.get("optional") is True
        and entry.get("url") in (None, "")
    )
    if not dropped:
        return given, ()
    drivers = {name: entry for name, entry in given.drivers.items() if name not in dropped}
    default = fallback if given.default in dropped else given.default
    return ManagerConfig(default=default, drivers=drivers), dropped


def _report(log: LogDriver, names: tuple[str, ...]) -> None:
    for name in names:
        log.write(LogRecord("info", UNCONFIGURED_EVENT, fields={"driver": name}))


def _built[D: Driver](manager: Manager[D]) -> dict[str, D]:
    """The drivers that ``manager`` built and caches, by name. ``Manager.build`` copies stay out."""
    return dict(manager._cache)


type BuiltListener = Callable[[str, MetricsDriver], None]


class LogManager(Manager[LogDriver]):
    """The log drivers: ``stdout``, ``victorialogs``, ``datadog``, ``fake``.

    Each one sends ``version`` and ``release`` of ``stamp`` on every line. ``setup`` reads
    ``level``, ``levels`` and ``budget`` of ``settings``. With ``target``, ``victorialogs``
    takes the app as its default ``service``. A ``victorialogs`` entry with ``optional: true``
    and no ``url`` is left out (``unconfigured`` names it), and ``stdout`` serves as the default
    when ``default`` named it.
    """

    kind = "observe.logs"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "stdout": StdoutLogDriver,
        "victorialogs": VictoriaLogsDriver,
        "datadog": DatadogLogDriver,
        "fake": FakeLogDriver,
    }

    def __init__(
        self,
        config: ManagerConfig | Mapping[str, Any],
        stamp: Stamp | None = None,
        *,
        settings: LogSettings | None = None,
        target: Target | None = None,
    ) -> None:
        kept, self.unconfigured = without_unconfigured(config, "stdout")
        super().__init__(kept)
        self._reported = False
        self.stamp = _bind_stamp(self, tuple(type(self).drivers), stamp)
        self.settings = settings if settings is not None else LogSettings()
        if target is not None:
            bound = partial(VictoriaLogsDriver, stamp=self.stamp, target=target)
            self.extend("victorialogs", bound)

    def built(self) -> dict[str, LogDriver]:
        """The drivers that a caller built, by name."""
        return _built(self)

    def report_unconfigured(self) -> None:
        """Write one ``observe.driver.unconfigured`` line per name of ``unconfigured`` on the
        default driver. A second call writes nothing."""
        if self.unconfigured and not self._reported:
            _report(self.driver(), self.unconfigured)
        self._reported = True


class MetricsManager(Manager[MetricsDriver]):
    """The metrics drivers: ``otlp``, ``victoriametrics``, ``datadog``, ``emf``, ``log``,
    ``none``, ``fake``.

    The ``log`` driver writes through a driver of ``logs``. Without ``logs`` it uses a
    ``LogManager`` with the ``stdout`` default. With ``target``, ``victoriametrics`` takes its
    ``instance`` as the default ``instance`` label. A ``victoriametrics`` entry with
    ``optional: true`` and no ``url`` is left out (``unconfigured`` names it), and ``none``
    serves as the default when ``default`` named it.
    """

    kind = "observe.metrics"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "otlp": OtlpMetricsDriver,
        "victoriametrics": VictoriaMetricsDriver,
        "datadog": DatadogMetricsDriver,
        "emf": EmfMetricsDriver,
        "none": NoneMetricsDriver,
        "fake": FakeMetricsDriver,
    }

    def __init__(
        self,
        config: ManagerConfig | Mapping[str, Any],
        logs: LogManager | None = None,
        *,
        target: Target | None = None,
    ) -> None:
        kept, self.unconfigured = without_unconfigured(config, "none")
        super().__init__(kept)
        self._reported = False
        self._logs = logs or LogManager(ManagerConfig(default="stdout"))
        self._factories.setdefault("log", self._log_driver)
        if target is not None:
            self.extend("victoriametrics", partial(VictoriaMetricsDriver, target=target))
        self._listeners: list[BuiltListener] = []

    def driver(self, name: str | None = None) -> MetricsDriver:
        """The named driver, or the default driver, built once. A new build calls each listener
        of ``on_built`` with the name and the driver, on the thread of the caller."""
        key = name or self.config.default
        fresh = key not in self._cache
        built = super().driver(name)
        if fresh:
            for listener in list(self._listeners):
                listener(key, built)
        return built

    def built(self) -> dict[str, MetricsDriver]:
        """The drivers that a caller built, by name."""
        return _built(self)

    def report_unconfigured(self) -> None:
        """Write one ``observe.driver.unconfigured`` line per name of ``unconfigured`` on the
        default driver of ``logs``. A second call writes nothing."""
        if self.unconfigured and not self._reported:
            _report(self._logs.driver(), self.unconfigured)
        self._reported = True

    def on_built(self, listener: BuiltListener) -> None:
        """Call ``listener`` with each driver that ``driver()`` builds from now on."""
        self._listeners.append(listener)

    def off_built(self, listener: BuiltListener) -> None:
        """Stop the calls of a listener of ``on_built``."""
        self._listeners.remove(listener)

    def _log_driver(self, cfg: dict[str, Any]) -> LogMetricsDriver:
        settings = LogMetricsSettings.model_validate(cfg)
        return LogMetricsDriver(cfg, self._logs.driver(settings.driver))


class ErrorManager(Manager[ErrorTracker]):
    """The error trackers: ``sentry`` (Sentry and GlitchTip), ``none``, ``fake``.

    ``sentry`` and ``fake`` take the release of ``stamp``.
    """

    kind = "observe.errors"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "sentry": SentryErrorTracker,
        "none": NoneErrorTracker,
        "fake": FakeErrorTracker,
    }

    def __init__(
        self, config: ManagerConfig | Mapping[str, Any], stamp: Stamp | None = None
    ) -> None:
        super().__init__(config)
        self.stamp = _bind_stamp(self, ("sentry", "fake"), stamp)

    def built(self) -> dict[str, ErrorTracker]:
        """The trackers that a caller built, by name."""
        return _built(self)

"""The dishka provider of launchwright-observe."""

from collections.abc import AsyncIterator, Iterator
from typing import Any, ClassVar

from dishka import Scope, provide
from launchwright.kernel import Clock, ManagerConfig, Provider, Settings, Stamp, Target
from launchwright.observe.services.capture import ErrorCapture, start_capture, stop_capture
from launchwright.observe.services.flush import ObserveFlush
from launchwright.observe.services.managers import ErrorManager, LogManager, MetricsManager
from launchwright.observe.services.redact import REDACT_TERMS, RedactWords, use_redact_terms
from launchwright.observe.settings import ObserveSettings


def _logs(
    settings: ObserveSettings, stamp: Stamp | None = None, target: Target | None = None
) -> LogManager:
    s = settings.logs
    config = ManagerConfig(default=s.default, drivers=s.drivers)
    return LogManager(config, stamp, settings=s, target=target)


def _metrics(
    settings: ObserveSettings, logs: LogManager, target: Target | None = None
) -> MetricsManager:
    s = settings.metrics
    return MetricsManager(ManagerConfig(default=s.default, drivers=s.drivers), logs, target=target)


def _errors(settings: ObserveSettings, stamp: Stamp | None = None) -> ErrorManager:
    s = settings.errors
    return ErrorManager(ManagerConfig(default=s.default, drivers=s.drivers), stamp)


class ObserveProvider(Provider):
    """Provides ``LogManager``, ``MetricsManager``, ``ErrorManager``, ``ObserveFlush`` and
    ``ErrorCapture`` at APP scope.

    ``boot`` builds every configured driver, so a missing config key fails at boot. A Victoria
    driver with ``optional: true`` and no ``url`` is left out, and the provided manager writes
    one ``observe.driver.unconfigured`` line with its name. The log
    drivers and the error trackers take the ``Stamp`` of the container, and the log and metrics
    drivers its ``Target``. ``ObserveFlush`` is eager: a ``SyncContainer`` starts the metrics
    timer at start, and its close flushes the metrics, the logs and the errors. An async app
    starts it with ``await container.get(ObserveFlush)``.
    ``ErrorCapture`` starts on the first ``get`` only. ``RedactWords`` is ``REDACT_TERMS``; the log
    and error managers make the default rule of ``redact`` take the provided words, and their close
    sets ``REDACT_TERMS`` back.
    """

    name = "observe"
    section = "observe"
    settings_model = ObserveSettings
    scope = Scope.APP
    eager: ClassVar[tuple[Any, ...]] = (ObserveFlush,)

    def boot(self, settings: Settings) -> None:
        section = settings.section("observe", ObserveSettings)
        logs = _logs(section)
        logs.check_drivers()
        _metrics(section, logs).check_drivers()
        _errors(section).check_drivers()

    @provide
    def redact_words(self) -> RedactWords:
        return RedactWords(REDACT_TERMS)

    @provide
    def logs(
        self, settings: ObserveSettings, stamp: Stamp, words: RedactWords, target: Target
    ) -> Iterator[LogManager]:
        use_redact_terms(words)
        manager = _logs(settings, stamp, target)
        manager.report_unconfigured()
        yield manager
        use_redact_terms(REDACT_TERMS)

    @provide
    def metrics(
        self, settings: ObserveSettings, logs: LogManager, target: Target
    ) -> MetricsManager:
        manager = _metrics(settings, logs, target)
        manager.report_unconfigured()
        return manager

    @provide
    def errors(
        self, settings: ObserveSettings, stamp: Stamp, words: RedactWords
    ) -> Iterator[ErrorManager]:
        use_redact_terms(words)
        yield _errors(settings, stamp)
        use_redact_terms(REDACT_TERMS)

    @provide
    async def flush(
        self, metrics: MetricsManager, errors: ErrorManager, logs: LogManager, clock: Clock
    ) -> AsyncIterator[ObserveFlush]:
        flush = ObserveFlush(metrics, errors, clock, logs)
        flush.start()
        yield flush
        await flush.stop()

    @provide
    async def capture(
        self, settings: ObserveSettings, errors: ErrorManager, clock: Clock
    ) -> AsyncIterator[ErrorCapture]:
        capture = ErrorCapture(errors)
        start_capture(capture)
        yield capture
        await stop_capture(capture, clock, settings.errors.drain_seconds)

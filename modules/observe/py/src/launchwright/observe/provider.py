"""The dishka provider of launchwright-observe."""

from collections.abc import AsyncIterator, Iterator
from typing import Any, ClassVar

from dishka import Scope, provide
from launchwright.kernel import Clock, ManagerConfig, Provider, Settings, Stamp
from launchwright.observe.services.capture import ErrorCapture, start_capture, stop_capture
from launchwright.observe.services.flush import ObserveFlush
from launchwright.observe.services.managers import ErrorManager, LogManager, MetricsManager
from launchwright.observe.services.redact import REDACT_TERMS, RedactWords, use_redact_terms
from launchwright.observe.settings import ObserveSettings


def _logs(settings: ObserveSettings, stamp: Stamp | None = None) -> LogManager:
    s = settings.logs
    return LogManager(ManagerConfig(default=s.default, drivers=s.drivers), stamp, settings=s)


def _metrics(settings: ObserveSettings, logs: LogManager) -> MetricsManager:
    s = settings.metrics
    return MetricsManager(ManagerConfig(default=s.default, drivers=s.drivers), logs)


def _errors(settings: ObserveSettings, stamp: Stamp | None = None) -> ErrorManager:
    s = settings.errors
    return ErrorManager(ManagerConfig(default=s.default, drivers=s.drivers), stamp)


class ObserveProvider(Provider):
    """Provides ``LogManager``, ``MetricsManager``, ``ErrorManager``, ``ObserveFlush`` and
    ``ErrorCapture`` at APP scope.

    ``boot`` builds every configured driver, so a missing config key fails at boot. The log
    drivers and the error trackers take the ``Stamp`` of the container. ``ObserveFlush`` is
    eager: a ``SyncContainer`` starts the metrics timer at start, and its close flushes the
    metrics and the errors. An async app starts it with ``await container.get(ObserveFlush)``.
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
        self, settings: ObserveSettings, stamp: Stamp, words: RedactWords
    ) -> Iterator[LogManager]:
        use_redact_terms(words)
        yield _logs(settings, stamp)
        use_redact_terms(REDACT_TERMS)

    @provide
    def metrics(self, settings: ObserveSettings, logs: LogManager) -> MetricsManager:
        return _metrics(settings, logs)

    @provide
    def errors(
        self, settings: ObserveSettings, stamp: Stamp, words: RedactWords
    ) -> Iterator[ErrorManager]:
        use_redact_terms(words)
        yield _errors(settings, stamp)
        use_redact_terms(REDACT_TERMS)

    @provide
    async def flush(
        self, metrics: MetricsManager, errors: ErrorManager, clock: Clock
    ) -> AsyncIterator[ObserveFlush]:
        flush = ObserveFlush(metrics, errors, clock)
        flush.start()
        yield flush
        await flush.stop()

    @provide
    async def capture(self, errors: ErrorManager, clock: Clock) -> AsyncIterator[ErrorCapture]:
        capture = ErrorCapture(errors)
        start_capture(capture)
        yield capture
        await stop_capture(capture, clock)

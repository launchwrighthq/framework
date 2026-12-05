"""The stdlib logging bridge: records of product loggers reach a log driver."""

from __future__ import annotations

import logging
import threading
from datetime import UTC, datetime
from typing import Any

from launchwright.kernel import ManagerConfig, trace_fields
from launchwright.kernel.logger import LEVELS, hand_over
from launchwright.observe.drivers.log.contract import LogDriver, LogLevel, LogRecord
from launchwright.observe.services.budget import log_budget
from launchwright.observe.services.capture import ErrorCapture, record_extra
from launchwright.observe.services.managers import LogManager

_log = logging.getLogger("launchwright.observe")


def level_name(levelno: int) -> LogLevel:
    """The driver level of a stdlib level. A level between two names takes the lower one."""
    if levelno >= logging.ERROR:
        return "error"
    if levelno >= logging.WARNING:
        return "warn"
    return "info" if levelno >= logging.INFO else "debug"


class LogBridge(logging.Handler):
    """A stdlib handler that writes each record to ``driver`` with ``app`` and ``process``, and
    with ``requestId`` and ``traceId`` inside a trace."""

    def __init__(self, app: str, process: str, driver: LogDriver) -> None:
        super().__init__()
        self.app = app
        self.process = process
        self.driver = driver
        # A driver that logs through the stdlib would call this handler again on its thread.
        self._writing = threading.local()

    def _fields(self, record: logging.LogRecord) -> dict[str, Any]:
        fields: dict[str, Any] = {"app": self.app, "process": self.process, "logger": record.name}
        fields.update(trace_fields())
        for key, value in record_extra(record).items():
            fields.setdefault(key, value)
        if record.exc_info:
            fields["error"] = logging.Formatter().formatException(record.exc_info)
        return fields

    def emit(self, record: logging.LogRecord) -> None:
        if getattr(self._writing, "active", False):
            return
        self._writing.active = True
        try:
            self.driver.write(
                LogRecord(
                    level=level_name(record.levelno),
                    msg=record.getMessage(),
                    time=datetime.fromtimestamp(record.created, UTC),
                    fields=self._fields(record),
                )
            )
        except Exception:  # noqa: BLE001 - the logging contract: handleError reports it on stderr
            self.handleError(record)
        finally:
            self._writing.active = False

    def flush(self) -> None:
        self.driver.flush()


def setup(
    app: str,
    logs: LogManager | None = None,
    *,
    level: LogLevel | None = None,
    exclusive: bool = False,
    capture: ErrorCapture | None = None,
) -> LogBridge:
    """Bridge the stdlib root logger to the default driver of ``logs`` for ``app``.

    ``app`` is ``<app>`` or ``<app>.<process>``. A bare app name uses the process named after the
    app. ``logs`` defaults to the ``stdout`` driver. A second call replaces the earlier bridge, so
    a record is written once. The root logger level becomes ``level``, else ``logs.level`` of the
    settings. ``logs.levels`` sets the level of each named logger, and ``logs.budget`` wraps the
    driver with ``log_budget``. The kernel logger ``launchwright`` then sends its records to the
    root handlers (``hand_over``). With ``exclusive``, every other root handler is removed.
    Without it, one warning line names each other root handler. ``capture`` (an ``ErrorCapture``
    of the container) joins the root logger too, with the app and process as tags, so an ERROR
    record with ``exc_info`` also reaches the error tracker.
    """
    name, _, process = app.partition(".")
    manager = logs if logs is not None else LogManager(ManagerConfig(default="stdout"))
    settings = manager.settings
    driver: LogDriver = manager.driver()
    if settings.budget is not None:
        driver = log_budget(driver, settings.budget.per_key, settings.budget.window_ms)
    bridge = LogBridge(name, process or name, driver)
    root = logging.getLogger()
    ours = (LogBridge, ErrorCapture)
    others = [h for h in root.handlers if not isinstance(h, ours)]
    for old in root.handlers[:]:
        if exclusive or isinstance(old, ours):
            root.removeHandler(old)
    root.addHandler(bridge)
    if capture is not None:
        capture.bind(name, process or name)
        root.addHandler(capture)
    root.setLevel(LEVELS[level or settings.level])
    hand_over()
    for logger_name, logger_level in settings.levels.items():
        logging.getLogger(logger_name).setLevel(LEVELS[logger_level])
    if not exclusive:
        for other in others:
            _log.warning(
                "observe.setup keeps the root handler %s, so its records also go there; "
                "pass exclusive=True to remove it",
                type(other).__name__,
                extra={"handler": type(other).__name__},
            )
    return bridge

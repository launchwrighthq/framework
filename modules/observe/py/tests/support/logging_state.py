"""Keeps the stdlib logging state of a test: the root handlers and level, the kernel loggers."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass

from launchwright.kernel.logger import HANDED_OVER
from launchwright.observe.services.capture import OBSERVE_LOGGER


@dataclass(frozen=True)
class LoggerState:
    level: int
    propagate: bool
    handlers: list[logging.Handler]
    handed_over: bool | None


def _take(logger: logging.Logger, pytest_handlers: list[logging.Handler]) -> LoggerState:
    own = [h for h in logger.handlers if h not in pytest_handlers]
    return LoggerState(logger.level, logger.propagate, own, getattr(logger, HANDED_OVER, None))


def _set(logger: logging.Logger, state: LoggerState) -> None:
    logger.handlers = list(state.handlers)
    logger.setLevel(state.level)
    logger.propagate = state.propagate
    if state.handed_over is not None:
        setattr(logger, HANDED_OVER, state.handed_over)
    elif hasattr(logger, HANDED_OVER):
        delattr(logger, HANDED_OVER)


NEW_PROCESS = LoggerState(logging.NOTSET, True, [], None)


@contextmanager
def kept_logging(*named: str) -> Iterator[None]:
    """Start the root logger with no handler, and the ``launchwright``, ``launchwright.observe``
    and ``named`` loggers as in a new process: no handler, level ``NOTSET``, propagation on and
    no ``hand_over`` mark. At the end, give each logger back its earlier state.

    At the start of each test phase, pytest adds its capture handlers to the root logger and to
    each logger that does not propagate. The kernel provider of a container that an earlier test
    built leaves ``launchwright`` non-propagating (``json_logger``). Then ``hand_over`` in
    ``setup`` turns propagation on, and each record reaches the capture handler twice. A root
    handler is such a pytest handler, so a logger gets back only its other handlers.
    """
    root = logging.getLogger()
    root_level, root_handlers = root.level, list(root.handlers)
    names = dict.fromkeys(("launchwright", OBSERVE_LOGGER, *named))
    loggers = [logging.getLogger(name) for name in names]
    states = [_take(logger, root_handlers) for logger in loggers]
    root.handlers = []
    for logger in loggers:
        _set(logger, NEW_PROCESS)
    try:
        yield
    finally:
        root.handlers = root_handlers
        root.setLevel(root_level)
        for logger, state in zip(loggers, states, strict=True):
            _set(logger, state)

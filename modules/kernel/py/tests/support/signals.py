"""Send a signal to the main thread at a known point of a stop on signals."""

from __future__ import annotations

import logging
import signal
import threading
from collections.abc import Iterator
from contextlib import contextmanager


def send(sig: signal.Signals) -> None:
    """Send ``sig`` to the main thread, which runs the Python signal handlers."""
    main = threading.main_thread().ident
    assert main is not None
    signal.pthread_kill(main, sig)


class _SendOn(logging.Handler):
    def __init__(self, message: str, sig: signal.Signals) -> None:
        super().__init__()
        self.message, self.sig = message, sig

    def emit(self, record: logging.LogRecord) -> None:
        if record.getMessage() == self.message:
            send(self.sig)


@contextmanager
def send_on(log: logging.Logger, message: str, sig: signal.Signals) -> Iterator[None]:
    """Send ``sig`` when ``log`` writes ``message``."""
    handler = _SendOn(message, sig)
    log.addHandler(handler)
    try:
        yield
    finally:
        log.removeHandler(handler)

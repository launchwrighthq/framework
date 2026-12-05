"""A JSON-lines logger that redacts secret fields."""

from __future__ import annotations

import json
import logging
import sys
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any, TextIO

from .errors import LaunchwrightError
from .key_words import redact_matcher
from .trace import trace_fields

LEVELS = {
    "debug": logging.DEBUG,
    "info": logging.INFO,
    "warn": logging.WARNING,
    "warning": logging.WARNING,
    "error": logging.ERROR,
}
LEVEL_NAMES = {logging.DEBUG: "debug", logging.INFO: "info", logging.WARNING: "warn"}
REDACTED = "[redacted]"
DEFAULT_REDACT = (
    "password",
    "secret",
    "token",
    "authorization",
    "api key",
    "access key",
    "private key",
)
"""The terms that the logger redacts by the word rule of ``secrets.redact`` (``key_matcher``). It
leaves out the bare word ``key`` of ``SECRET_WORDS``: a log line names cache, storage and config
keys. The project words of ``secrets.redact.words`` add to it. TS: ``DEFAULT_REDACT``."""
# The mark on a logger that ``hand_over`` gave to the root handlers.
HANDED_OVER = "launchwright_handed_over"
# The attributes of every LogRecord. Any other attribute came from ``extra=`` and is a field.
RECORD_ATTRS = frozenset(vars(logging.makeLogRecord({}))) | {"message", "asctime", "taskName"}


class JsonFormatter(logging.Formatter):
    """Formats a record as one JSON object. A field whose key holds the words of a redact term in
    a row (``redact_matcher``) is hidden, so ``api_key`` is hidden and ``monkey`` is not. A key
    of ``allow`` or of ``secrets.redact.allow`` stays visible.

    ``bindings`` go on every line. A field of the record with the same key wins. A line written
    inside a trace (``use_trace``) also gets ``requestId`` and ``traceId``.
    """

    def __init__(
        self,
        redact: Sequence[str],
        bindings: Mapping[str, Any] | None = None,
        allow: Sequence[str] = (),
    ) -> None:
        super().__init__()
        self._secret = redact_matcher(redact, allow=allow)
        self.bindings = dict(bindings or {})

    def _hide(self, value: Any) -> Any:
        if isinstance(value, dict):
            return {
                k: REDACTED if self._secret(str(k)) else self._hide(v) for k, v in value.items()
            }
        if isinstance(value, list | tuple):
            return [self._hide(v) for v in value]
        return value

    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": LEVEL_NAMES.get(record.levelno, "error"),
            "logger": record.name,
            "msg": record.getMessage(),
        }
        fields = {
            **trace_fields(),
            **self.bindings,
            **{k: v for k, v in vars(record).items() if k not in RECORD_ATTRS},
        }
        entry.update(self._hide(fields))
        if record.exc_info:
            entry["error"] = self.formatException(record.exc_info)
        return json.dumps(entry, default=str)


def json_logger(
    level: str = "info",
    redact: Sequence[str] = DEFAULT_REDACT,
    *,
    name: str = "launchwright",
    stream: TextIO | None = None,
    bindings: Mapping[str, Any] | None = None,
    allow: Sequence[str] = (),
) -> logging.Logger:
    """Configure the logger ``name`` to write JSON lines to ``stream`` (stderr by default).

    Pass fields with ``extra=``. ``bindings`` go on every line; the kernel binds ``release``.
    ``allow`` lists keys that stay visible, as ``secrets.redact.allow`` does.
    A second call replaces the handler, so lines never repeat. After ``hand_over(name)``, the
    call changes nothing and returns the logger.
    """
    numeric = LEVELS.get(level.lower())
    if numeric is None:
        raise LaunchwrightError(
            "kernel.logger.level",
            f"unknown log level '{level}'",
            context={"level": level, "known": sorted(LEVELS)},
        )
    logger = logging.getLogger(name)
    if getattr(logger, HANDED_OVER, False):
        return logger
    _remove_json_handlers(logger)
    handler = logging.StreamHandler(stream if stream is not None else sys.stderr)
    handler.setFormatter(JsonFormatter(redact, bindings, allow))
    logger.addHandler(handler)
    logger.setLevel(numeric)
    logger.propagate = False
    return logger


def _remove_json_handlers(logger: logging.Logger) -> None:
    for old in [h for h in logger.handlers if isinstance(h.formatter, JsonFormatter)]:
        logger.removeHandler(old)


def hand_over(name: str = "launchwright") -> logging.Logger:
    """Send the records of the logger ``name`` to the root handlers, such as a log bridge.

    It removes the JSON handler, turns propagation on and clears the level, so the root level
    applies. A later ``json_logger`` call for ``name`` keeps this state.
    """
    logger = logging.getLogger(name)
    _remove_json_handlers(logger)
    logger.propagate = True
    logger.setLevel(logging.NOTSET)
    setattr(logger, HANDED_OVER, True)
    return logger

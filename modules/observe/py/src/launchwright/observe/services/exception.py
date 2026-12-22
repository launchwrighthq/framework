"""Error events in the Sentry event format. Every error tracker builds this shape."""

from __future__ import annotations

import json
import traceback
import uuid
from typing import Any

from launchwright.kernel import Clock, LaunchwrightError, SystemClock
from launchwright.observe.drivers.errors.contract import ErrorContext
from launchwright.observe.services.package import PACKAGE_VERSION
from launchwright.observe.services.redact import is_secret_param, redact
from launchwright.observe.services.scrub import scrub_value

MAX_CAUSES = 5
"""The most causes that an event lists after the raised error."""

SDK = {"name": "launchwright.observe", "version": PACKAGE_VERSION}


def event_id() -> str:
    """A new event id: 32 lower-case hex characters."""
    return uuid.uuid4().hex


def _frames(error: BaseException) -> list[dict[str, Any]]:
    """The stack frames of a raised error, the oldest call first."""
    return [
        {"function": f.name, "filename": f.filename, "lineno": f.lineno}
        for f in traceback.extract_tb(error.__traceback__)
    ]


def _cause(error: BaseException) -> BaseException | None:
    if error.__cause__ is not None:
        return error.__cause__
    return None if error.__suppress_context__ else error.__context__


def _info(error: object) -> dict[str, Any]:
    if isinstance(error, BaseException):
        out: dict[str, Any] = {"type": type(error).__name__, "value": str(error)}
        frames = _frames(error)
        if frames:
            out["stacktrace"] = {"frames": frames}
        return out
    # A raised non-exception value becomes text here, so drop and redact its keys first.
    value = (
        error
        if isinstance(error, str)
        else json.dumps(scrub_value(redact(error), drop_keys=True), default=str)
    )
    return {"type": "Error", "value": value}


def exception_chain(error: object) -> list[dict[str, Any]]:
    """The exception chain: the oldest cause first, the raised error last, as Sentry expects."""
    chain: list[dict[str, Any]] = []
    seen: set[int] = set()
    current: object | None = error
    while current is not None and id(current) not in seen and len(chain) <= MAX_CAUSES:
        seen.add(id(current))
        chain.append(_info(current))
        current = _cause(current) if isinstance(current, BaseException) else None
    chain.reverse()
    return chain


def build_event(
    error: object,
    context: ErrorContext | None = None,
    *,
    platform: str = "python",
    environment: str | None = None,
    release: str | None = None,
    server_name: str | None = None,
    clock: Clock | None = None,
) -> dict[str, Any]:
    """Build a redacted and scrubbed event. A ``LaunchwrightError`` adds the tag ``error.code``
    and its context as ``extra.errorContext``. ``scrub_value`` removes URL passwords, bearer
    values and bot tokens from every string, the exception values included, and drops the keys
    of ``DROPPED_KEYS``, so no error tracker sees them. A URL keeps its query, and only the value of
    a secret parameter is hidden. ``clock`` gives ``timestamp``."""
    ctx: ErrorContext = context or {}
    tags: dict[str, Any] = dict(ctx.get("tags", {}))
    extra: dict[str, Any] = dict(ctx.get("extra", {}))
    if isinstance(error, LaunchwrightError):
        tags["error.code"] = error.code
        if error.context:
            extra["errorContext"] = error.context
    event: dict[str, Any] = {
        "event_id": event_id(),
        "timestamp": (clock or SystemClock())
        .now()
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
        "platform": platform,
        "level": ctx.get("level", "error"),
    }
    for key, value in (
        ("environment", environment),
        ("release", release),
        ("server_name", server_name),
    ):
        if value:
            event[key] = value
    event["exception"] = {"values": exception_chain(error)}
    event["tags"] = tags
    event["extra"] = extra
    if "user" in ctx:
        event["user"] = dict(ctx["user"])
    if "request" in ctx:
        event["request"] = dict(ctx["request"])
    event["sdk"] = dict(SDK)
    cleaned: dict[str, Any] = scrub_value(
        redact(event), drop_keys=True, secret_param=is_secret_param
    )
    return cleaned

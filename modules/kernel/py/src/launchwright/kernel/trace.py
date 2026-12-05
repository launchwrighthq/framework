"""The trace context of one unit of work: a W3C ``traceparent`` and a request id.

A request, a job run and an outbox delivery each run inside one. TS twin: ``services/trace.mts``.
"""

from __future__ import annotations

import re
import secrets
import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

_TRACEPARENT = re.compile(r"^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(?:-.*)?$")
_ZERO_TRACE = "0" * 32
_ZERO_SPAN = "0" * 16

REQUEST_ID = re.compile(r"^[A-Za-z0-9._:/+=@-]{1,128}$")
"""A request id that a peer may send: 1 to 128 visible characters without spaces or quotes."""


@dataclass(frozen=True)
class TraceContext:
    """The trace of the running work. ``span_id`` is the span of this process."""

    trace_id: str
    """32 lowercase hex characters, the same in every process of the trace."""
    span_id: str
    """16 lowercase hex characters."""
    flags: str = "01"
    """The trace flags byte as 2 hex characters. ``01`` is sampled."""
    request_id: str | None = None
    """The id of the request that started the work, or None."""


@dataclass(frozen=True)
class Traceparent:
    """The parts of a valid ``traceparent`` header."""

    trace_id: str
    parent_id: str
    flags: str


def parse_traceparent(value: str | None) -> Traceparent | None:
    """The parts of a ``traceparent`` value, or None for an absent or invalid value."""
    text = (value or "").strip()
    match = _TRACEPARENT.match(text)
    if match is None:
        return None
    version, trace_id, parent_id, flags = match.groups()
    if version == "ff" or trace_id == _ZERO_TRACE or parent_id == _ZERO_SPAN:
        return None
    if version == "00" and len(text) != 55:
        return None
    return Traceparent(trace_id, parent_id, flags)


def format_traceparent(trace: TraceContext) -> str:
    """The ``traceparent`` header of ``trace``, with version ``00``."""
    return f"00-{trace.trace_id}-{trace.span_id}-{trace.flags}"


def start_trace(
    parent: str | None = None, request_id: str | None = None, *, new_request_id: bool = False
) -> TraceContext:
    """A new span. With a valid ``parent`` traceparent it continues that trace, else it starts
    a new one. A valid ``request_id`` is kept, else ``new_request_id`` makes a new UUID."""
    found = parse_traceparent(parent)
    given = request_id if request_id is not None and REQUEST_ID.match(request_id) else None
    if given is None and new_request_id:
        given = str(uuid.uuid4())
    return TraceContext(
        trace_id=found.trace_id if found else secrets.token_hex(16),
        span_id=secrets.token_hex(8),
        flags=found.flags if found else "01",
        request_id=given,
    )


_CURRENT: ContextVar[TraceContext | None] = ContextVar("launchwright_trace", default=None)


@contextmanager
def use_trace(trace: TraceContext) -> Iterator[TraceContext]:
    """Make ``trace`` the current trace inside the ``with`` block. A task that the block starts
    copies it."""
    token = _CURRENT.set(trace)
    try:
        yield trace
    finally:
        _CURRENT.reset(token)


def current_trace() -> TraceContext | None:
    """The trace of the running work, or None outside one."""
    return _CURRENT.get()


def trace_fields() -> dict[str, str]:
    """The log fields of the current trace: ``requestId`` and ``traceId``. Empty outside one."""
    trace = _CURRENT.get()
    if trace is None:
        return {}
    if trace.request_id is None:
        return {"traceId": trace.trace_id}
    return {"requestId": trace.request_id, "traceId": trace.trace_id}


def trace_carrier(trace: TraceContext | None = None) -> dict[str, str] | None:
    """The carrier of ``trace`` (default the current trace) for a job or event row: the
    ``traceparent`` and the ``request_id``. None outside a trace."""
    found = trace if trace is not None else _CURRENT.get()
    if found is None:
        return None
    carrier = {"traceparent": format_traceparent(found)}
    if found.request_id is not None:
        carrier["request_id"] = found.request_id
    return carrier


def trace_from_carrier(carrier: Any) -> TraceContext:
    """The trace of work that a row started: a child span of the carrier, with its request id.
    A None or invalid carrier starts a new trace."""
    fields: Mapping[str, Any] = carrier if isinstance(carrier, Mapping) else {}
    parent = fields.get("traceparent")
    request_id = fields.get("request_id")
    return start_trace(
        parent if isinstance(parent, str) else None,
        request_id if isinstance(request_id, str) else None,
    )

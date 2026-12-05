"""The log driver interface. It mirrors ``drivers/log/contract.mts``."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal, Protocol, runtime_checkable

from launchwright.kernel import Stamp, SystemClock, dev_stamp
from launchwright.observe.services.redact import redact, redact_text

SPEC_VERSION = "1"
"""The version of the log driver interface. A breaking change bumps it."""

CAPABILITIES = ("batch",)
"""``batch``: write() buffers records, and flush() or a full batch sends them."""

type LogLevel = Literal["debug", "info", "warn", "error"]


@dataclass(frozen=True)
class LogRecord:
    """One log line before a driver formats it. ``time`` defaults to the current time."""

    level: LogLevel
    msg: str
    time: datetime | None = None
    fields: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class LogLine:
    """A record after redaction, ready for a driver to format."""

    level: LogLevel
    time: str
    msg: str
    fields: dict[str, Any]


def iso_time(value: datetime) -> str:
    """ISO 8601 in UTC with milliseconds and ``Z``, the same text as the TS side."""
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def driver_stamp(stamp: Stamp | None) -> Stamp:
    """The stamp of a driver. A driver built outside a container gets ``dev_stamp()``."""
    return stamp if stamp is not None else dev_stamp()


def to_line(record: LogRecord, stamp: Stamp, now: Callable[[], datetime] | None = None) -> LogLine:
    """Redact the fields and the message text of a record, fix its time and add ``version`` and
    ``release`` of the stamp first. A record field of the same name does not replace them. Every
    log driver calls it. ``now`` gives the time of a record without one."""
    fields: dict[str, Any] = {"version": stamp.version, "release": stamp.release}
    for key, value in redact(dict(record.fields)).items():
        fields.setdefault(key, value)
    return LogLine(
        level=record.level,
        time=iso_time(record.time or (now or SystemClock().now)()),
        msg=redact_text(record.msg),
        fields=fields,
    )


@runtime_checkable
class LogDriver(Protocol):
    """A log sink."""

    name: str
    spec_version: str
    capabilities: frozenset[str]

    def supports(self, cap: str) -> bool: ...

    def write(self, record: LogRecord) -> None: ...

    def flush(self) -> None: ...

"""The ``datadog`` log driver. It mirrors ``drivers/log/datadog.mts``."""

from __future__ import annotations

import json
from typing import Any

from launchwright.kernel import BaseDriver, Stamp
from launchwright.observe.drivers.log.contract import (
    SPEC_VERSION,
    LogLine,
    LogRecord,
    driver_stamp,
    to_line,
)
from launchwright.observe.services.batch import DEFAULT_MAX_LINES, LineBatch
from launchwright.observe.services.datadog import DatadogSite
from launchwright.observe.services.http import SyncTransport, post_sync, urllib_sync_transport
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

_RESERVED = frozenset({"message", "status", "service", "ddsource", "ddtags", "hostname", "date"})


class DatadogLogSettings(BaseModel):
    """Config of the ``datadog`` log driver. It takes the TS key names (``apiKey``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    api_key: str = Field(min_length=1)
    """The Datadog API key. It goes in the ``DD-API-KEY`` header and never into a log."""
    site: DatadogSite = "datadoghq.com"
    service: str = Field(default="app", min_length=1)
    source: str = Field(default="launchwright", min_length=1)
    tags: list[str] = []
    hostname: str | None = Field(default=None, min_length=1)
    batch_size: int = Field(default=100, gt=0, le=1000)
    """The logs intake accepts at most 1000 entries per request."""
    flush_ms: int = Field(default=1000, ge=0)
    timeout_ms: int = Field(default=10_000, gt=0)
    """Milliseconds before a send fails with ``observe.log.send``."""
    max_lines: int = Field(default=DEFAULT_MAX_LINES, gt=0)
    """The lines that wait for a send. A full queue drops the oldest line."""


class DatadogLogDriver(BaseDriver):
    """Sends lines to the Datadog logs intake (``POST https://http-intake.logs.<site>/api/v2/logs``).

    Each entry holds ``message``, ``status``, ``date``, ``service``, ``ddsource``, ``ddtags``,
    ``version``, ``release`` and the redacted fields. ``write()`` returns at once; a
    daemon thread sends, and ``flush()`` waits for it.
    """

    def __init__(
        self,
        cfg: dict[str, Any],
        *,
        transport: SyncTransport | None = None,
        stamp: Stamp | None = None,
    ) -> None:
        super().__init__("datadog", SPEC_VERSION, ["batch"])
        self._stamp = driver_stamp(stamp)
        self.settings = DatadogLogSettings.model_validate(cfg)
        self._transport = transport or urllib_sync_transport(self.settings.timeout_ms / 1000)
        self._batch = LineBatch(
            self._send,
            self.settings.batch_size,
            self.settings.flush_ms,
            driver="datadog",
            max_lines=self.settings.max_lines,
        )

    def write(self, record: LogRecord) -> None:
        self._batch.push(to_line(record, self._stamp))

    def flush(self) -> None:
        self._batch.flush()

    @property
    def dropped_lines(self) -> int:
        """The lines that a full queue dropped."""
        return self._batch.dropped

    @property
    def pending_lines(self) -> int:
        """The lines that wait for a send."""
        return self._batch.pending

    def _send(self, lines: list[LogLine]) -> None:
        s = self.settings
        entries = []
        for line in lines:
            entry: dict[str, Any] = {
                "message": line.msg,
                "status": line.level,
                "date": line.time,
                "service": s.service,
                "ddsource": s.source,
            }
            if s.tags:
                entry["ddtags"] = ",".join(s.tags)
            if s.hostname:
                entry["hostname"] = s.hostname
            entry.update({k: v for k, v in line.fields.items() if k not in _RESERVED})
            entries.append(entry)
        headers = {"content-type": "application/json", "DD-API-KEY": s.api_key}
        post_sync(
            self._transport,
            "observe.log.send",
            "datadog",
            f"https://http-intake.logs.{s.site}/api/v2/logs",
            headers,
            json.dumps(entries, default=str).encode(),
        )

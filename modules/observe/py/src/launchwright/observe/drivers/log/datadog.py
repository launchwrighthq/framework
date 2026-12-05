"""The ``datadog`` log driver. It mirrors ``drivers/log/datadog.mts``."""

from __future__ import annotations

import json
from typing import Any, ClassVar

from launchwright.kernel import SectionModel, Stamp
from launchwright.observe.drivers.log.contract import LogLine
from launchwright.observe.services.batch import DEFAULT_MAX_LINES, FLUSH_DEADLINE_S
from launchwright.observe.services.batch_driver import BatchLogDriver
from launchwright.observe.services.datadog import DatadogSite
from launchwright.observe.services.http import SyncTransport, post_sync
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

_RESERVED = frozenset({"message", "status", "service", "ddsource", "ddtags", "hostname", "date"})


class DatadogLogSettings(SectionModel):
    """Config of the ``datadog`` log driver. It takes the TS key names (``apiKey``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    ts_keys: ClassVar[frozenset[str]] = frozenset({"appKey"})

    api_key: str = Field(min_length=1)
    """The Datadog API key. It goes in the ``DD-API-KEY`` header and never into a log."""
    site: DatadogSite = "datadoghq.com"
    service: str = Field(default="app", min_length=1)
    source: str = Field(default="launchwright", min_length=1)
    tags: list[str] = Field(default_factory=list)
    hostname: str | None = Field(default=None, min_length=1)
    batch_size: int = Field(default=100, gt=0, le=1000)
    """The logs intake accepts at most 1000 entries per request."""
    flush_ms: int = Field(default=1000, ge=0)
    timeout_ms: int = Field(default=10_000, gt=0)
    """Milliseconds before a send fails with ``observe.log.send``."""
    max_lines: int = Field(default=DEFAULT_MAX_LINES, gt=0)
    """The lines that wait for a send. A full queue drops the oldest line."""
    flush_deadline_seconds: float = Field(default=FLUSH_DEADLINE_S, gt=0)
    """The seconds that ``flush()`` waits for the waiting lines to go out."""


class DatadogLogDriver(BatchLogDriver):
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
        self.settings = DatadogLogSettings.model_validate(cfg)
        super().__init__("datadog", self.settings, transport=transport, stamp=stamp)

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

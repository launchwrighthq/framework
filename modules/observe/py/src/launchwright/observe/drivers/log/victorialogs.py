"""The ``victorialogs`` log driver. It mirrors ``drivers/log/victorialogs.mts``."""

from __future__ import annotations

import json
from typing import Any
from urllib.parse import urlencode

from launchwright.kernel import SectionModel, Stamp, Target
from launchwright.observe.drivers.log.contract import LogLine
from launchwright.observe.services.batch import DEFAULT_MAX_LINES, FLUSH_DEADLINE_S
from launchwright.observe.services.batch_driver import BatchLogDriver
from launchwright.observe.services.http import SyncTransport, post_sync
from pydantic import AnyHttpUrl, ConfigDict, Field
from pydantic.alias_generators import to_camel

_RESERVED = frozenset({"_msg", "_time", "level", "service"})


class VictoriaLogsSettings(SectionModel):
    """Config of the ``victorialogs`` driver. It takes the TS key names (``streamFields``)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    url: AnyHttpUrl
    """The VictoriaLogs base URL, for example ``http://victorialogs:9428``."""
    optional: bool = False
    """True: ``LogManager`` leaves this driver out when ``url`` is absent or empty."""
    service: str = Field(default="app", min_length=1)
    stream_fields: list[str] = Field(default_factory=lambda: ["service"])
    authorization: str | None = Field(default=None, min_length=1)
    """The whole ``Authorization`` header, for example ``Bearer <token>``."""
    account_id: str | None = None
    project_id: str | None = None
    batch_size: int = Field(default=100, gt=0)
    flush_ms: int = Field(default=1000, ge=0)
    timeout_ms: int = Field(default=10_000, gt=0)
    """Milliseconds before a send fails with ``observe.log.send``."""
    max_lines: int = Field(default=DEFAULT_MAX_LINES, gt=0)
    """The lines that wait for a send. A full queue drops the oldest line."""
    flush_deadline_seconds: float = Field(default=FLUSH_DEADLINE_S, gt=0)
    """The seconds that ``flush()`` waits for the waiting lines to go out."""


class VictoriaLogsDriver(BatchLogDriver):
    """Sends lines to the VictoriaLogs JSON line ingest API (``POST /insert/jsonline``).

    Each line holds ``_msg``, ``_time``, ``level``, ``service``, ``version``, ``release`` and the
    redacted fields. Without a ``service`` in the config, ``service`` is the app of ``target``,
    else ``app``.
    ``write()`` returns at once. A daemon thread sends, and ``flush()`` waits for it.
    """

    def __init__(
        self,
        cfg: dict[str, Any],
        *,
        transport: SyncTransport | None = None,
        stamp: Stamp | None = None,
        target: Target | None = None,
    ) -> None:
        if target is not None and target.app is not None:
            cfg = {"service": target.app, **cfg}
        self.settings = VictoriaLogsSettings.model_validate(cfg)
        super().__init__("victorialogs", self.settings, transport=transport, stamp=stamp)

    def _send(self, lines: list[LogLine]) -> None:
        s = self.settings
        query = urlencode(
            {
                "_stream_fields": ",".join(s.stream_fields),
                "_msg_field": "_msg",
                "_time_field": "_time",
            }
        )
        url = f"{str(s.url).rstrip('/')}/insert/jsonline?{query}"
        headers = {"content-type": "application/stream+json"}
        if s.authorization:
            headers["authorization"] = s.authorization
        if s.account_id:
            headers["AccountID"] = s.account_id
        if s.project_id:
            headers["ProjectID"] = s.project_id
        rows = []
        for line in lines:
            row: dict[str, Any] = {
                "_msg": line.msg,
                "_time": line.time,
                "level": line.level,
                "service": s.service,
            }
            row.update({k: v for k, v in line.fields.items() if k not in _RESERVED})
            rows.append(json.dumps(row, default=str) + "\n")
        post_sync(
            self._transport,
            "observe.log.send",
            "victorialogs",
            url,
            headers,
            "".join(rows).encode(),
        )

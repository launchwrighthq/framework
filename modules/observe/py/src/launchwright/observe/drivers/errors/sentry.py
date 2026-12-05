"""The ``sentry`` error tracker: Sentry envelopes over HTTP. GlitchTip takes the same protocol."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any, ClassVar
from urllib.parse import unquote, urlsplit

from launchwright.kernel import BaseDriver, SectionModel, Stamp, SystemClock, dev_stamp
from launchwright.observe.drivers.errors.contract import SPEC_VERSION, ErrorContext
from launchwright.observe.services.exception import build_event
from launchwright.observe.services.http import Transport, post, urllib_transport
from launchwright.observe.services.package import PACKAGE_VERSION
from pydantic import ConfigDict, field_validator
from pydantic.alias_generators import to_camel

SENTRY_CLIENT = f"launchwright.observe/{PACKAGE_VERSION}"
"""The ``sentry_client`` of the auth header: the name and the version of this distribution."""


@dataclass(frozen=True)
class Dsn:
    public_key: str
    project_id: str
    envelope_url: str
    """``<scheme>://<host>[:port]<path>/api/<project id>/envelope/``"""


def parse_dsn(dsn: str) -> Dsn:
    """Parse a DSN. A bad DSN raises ``ValueError``; the message omits the DSN."""
    parts = urlsplit(dsn)
    segments = [s for s in parts.path.split("/") if s]
    if parts.scheme not in ("http", "https") or not parts.username or not segments:
        raise ValueError("the DSN needs the form https://<public key>@<host>/<project id>")
    project_id = segments.pop()
    host = parts.netloc.rsplit("@", 1)[-1]
    path = "/" + "/".join(segments) if segments else ""
    return Dsn(
        public_key=unquote(parts.username),
        project_id=project_id,
        envelope_url=f"{parts.scheme}://{host}{path}/api/{project_id}/envelope/",
    )


class SentrySettings(SectionModel):
    """Config of the ``sentry`` driver. It takes the TS key names too (``serverName``).

    ``release`` is removed: the driver sends the release of the stamp, so a value is refused.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    ts_keys: ClassVar[frozenset[str]] = frozenset(
        {"apiToken", "organization", "project", "apiUrl", "timeoutMs"}
    )

    dsn: str
    environment: str | None = None
    release: object = None
    server_name: str | None = None

    @field_validator("dsn")
    @classmethod
    def _valid_dsn(cls, value: str) -> str:
        parse_dsn(value)
        return value

    @field_validator("release")
    @classmethod
    def _removed_release(cls, value: object) -> object:
        raise ValueError(
            "is removed: the sentry driver sends the release of settings section stamp (LW_RELEASE)"
        )


def envelope(event: dict[str, Any], dsn: str, sent_at: datetime | None = None) -> bytes:
    """Serialise one event as a Sentry envelope: envelope header, item header, event.

    ``sent_at`` is the send time, timezone-aware UTC. Default: the time of ``SystemClock``.
    """
    payload = json.dumps(event, separators=(",", ":"), default=str).encode()
    sent = (sent_at or SystemClock().now()).isoformat(timespec="milliseconds")
    header = {"event_id": event["event_id"], "sent_at": sent.replace("+00:00", "Z"), "dsn": dsn}
    item = {"type": "event", "content_type": "application/json", "length": len(payload)}
    return b"\n".join([json.dumps(header).encode(), json.dumps(item).encode(), payload, b""])


class SentryErrorTracker(BaseDriver):
    """Sends each error as a Sentry envelope to ``POST <host>/api/<project id>/envelope/``.

    Each event carries the release id of the stamp.
    """

    def __init__(
        self,
        cfg: dict[str, Any],
        *,
        transport: Transport | None = None,
        stamp: Stamp | None = None,
    ) -> None:
        super().__init__("sentry", SPEC_VERSION, ["export"])
        self.release = (stamp if stamp is not None else dev_stamp()).release
        self.settings = SentrySettings.model_validate(cfg)
        self.dsn = parse_dsn(self.settings.dsn)
        self._transport = transport or urllib_transport()

    async def capture(self, error: object, context: ErrorContext | None = None) -> str:
        event = build_event(
            error,
            context,
            platform="python",
            environment=self.settings.environment,
            release=self.release,
            server_name=self.settings.server_name,
        )
        headers = {
            "content-type": "application/x-sentry-envelope",
            "x-sentry-auth": (
                f"Sentry sentry_version=7, sentry_client={SENTRY_CLIENT}, "
                f"sentry_key={self.dsn.public_key}"
            ),
        }
        await post(
            self._transport,
            "observe.errors.send",
            "sentry",
            self.dsn.envelope_url,
            headers,
            envelope(event, self.settings.dsn),
        )
        return str(event["event_id"])

    async def flush(self) -> None:
        """capture() waits for its send, so nothing is in flight."""
        return None

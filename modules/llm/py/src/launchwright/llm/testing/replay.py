"""Replays recorded HTTP exchanges: the same fixture files as the TS tests.

``Replay.transport`` serves the httpx drivers; ``Replay.sdk_transport`` serves the Anthropic SDK,
which runs on httpx2. A request that no exchange matches raises.
"""

from __future__ import annotations

import base64
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
import httpx2

from ..services.types import DriverProfile


@dataclass
class ReplayedRequest:
    method: str
    url: str
    headers: dict[str, str]
    body: str
    json: Any = None


def load_exchanges(path: str | Path) -> list[dict[str, Any]]:
    data = json.loads(Path(path).read_text())
    if not isinstance(data, list):
        raise ValueError(f"{path} is not a list of recorded exchanges")
    return data


def _form_text(content: bytes, content_type: str) -> str:
    """The text fields of a multipart body as ``name=value`` lines, as the TS replay gives them."""
    if "multipart/form-data" not in content_type:
        return content.decode(errors="replace")
    boundary = content_type.split("boundary=")[-1].strip('"').encode()
    lines = []
    for part in content.split(b"--" + boundary):
        head, _, value = part.partition(b"\r\n\r\n")
        if b'name="' not in head:
            continue
        name = head.split(b'name="')[1].split(b'"')[0].decode()
        if b"filename=" in head:
            lines.append(f"{name}=<file {len(value.rstrip(b'\r\n'))} bytes>")
        else:
            lines.append(f"{name}={value.rstrip(b'\r\n').decode(errors='replace')}")
    return "\n".join(lines)


@dataclass
class Replay:
    exchanges: Sequence[Mapping[str, Any]]
    requests: list[ReplayedRequest] = field(default_factory=list)

    def _answer(
        self, method: str, url: str, headers: Mapping[str, str], content: bytes
    ) -> tuple[int, dict[str, str], bytes]:
        lower = {k.lower(): v for k, v in headers.items()}
        ctype = lower.get("content-type", "")
        body = _form_text(content, ctype)
        parsed = json.loads(body) if body and "json" in ctype else None
        self.requests.append(ReplayedRequest(method, url, lower, body, parsed))
        parts = urlsplit(url)
        for e in self.exchanges:
            m = e["match"]
            if (
                m["method"].upper() == method
                and parts.path.endswith(m["path"])
                and (not m.get("host") or m["host"] == parts.netloc)
                and (not m.get("bodyIncludes") or m["bodyIncludes"] in body)
            ):
                r = e["response"]
                if "sse" in r:
                    ctype_out, payload = "text/event-stream", r["sse"].encode()
                elif "base64" in r:
                    ctype_out, payload = "application/octet-stream", base64.b64decode(r["base64"])
                elif "json" in r:
                    ctype_out, payload = "application/json", json.dumps(r["json"]).encode()
                else:
                    ctype_out, payload = "text/plain", str(r.get("text", "")).encode()
                return (
                    int(r["status"]),
                    {"content-type": ctype_out, **r.get("headers", {})},
                    payload,
                )
        raise LookupError(
            f"no recorded exchange matches {method} {parts.path} (body starts: {body[:120]})"
        )

    def _httpx(self, request: httpx.Request) -> httpx.Response:
        status, headers, payload = self._answer(
            request.method, str(request.url), dict(request.headers), request.read()
        )
        return httpx.Response(status, headers=headers, content=payload)

    def _httpx2(self, request: httpx2.Request) -> httpx2.Response:
        status, headers, payload = self._answer(
            request.method, str(request.url), dict(request.headers), request.read()
        )
        return httpx2.Response(status, headers=headers, content=payload)

    @property
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._httpx)

    @property
    def sdk_transport(self) -> httpx2.MockTransport:
        return httpx2.MockTransport(self._httpx2)


def replay(exchanges: Sequence[Mapping[str, Any]]) -> Replay:
    return Replay(list(exchanges))


def recorded_profile(name: str, path: str | Path, **extra: Any) -> DriverProfile:
    """A driver profile named ``name`` whose HTTP transports answer from the recorded ``path``."""
    r = replay(load_exchanges(path))
    return DriverProfile(
        name=name, timeout_ms=5_000, transport=r.transport, sdk_transport=r.sdk_transport, **extra
    )

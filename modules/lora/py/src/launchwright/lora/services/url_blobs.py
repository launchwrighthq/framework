"""The GET and the PUT of presigned URLs with the standard library, for a host replica.

``url_get`` and ``url_put`` fit the ``get`` and ``put`` of ``run_typed_train_call``, with the
default settings. ``UrlBlobs.of(settings)`` gives the pair with the ``lora.transfer*`` keys. A
transfer resolves the host once, refuses a private address unless the settings allow one,
connects to the checked address, follows no redirect and caps the GET body. A presigned URL is a
credential, so no error context holds it.
"""

from __future__ import annotations

import asyncio
import http.client
import ipaddress
import socket
import ssl
import urllib.parse
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from launchwright.kernel import LaunchwrightError

if TYPE_CHECKING:
    from ..settings import LoraSettings

#: Seconds without a byte before a transfer fails.
TIMEOUT_SECONDS = 600.0
#: The largest GET body in bytes: 2 GiB. ``get`` holds the body in memory.
MAX_BYTES = 2 * 1024**3
_CHUNK = 64 * 1024
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def transfer_error(method: str, status: int | None = None) -> LaunchwrightError:
    return LaunchwrightError(
        "lora.call.transfer",
        f"the {method} of a presigned URL failed",
        context={"method": method, "status": status},
    )


def _refused(method: str, message: str, **context: Any) -> LaunchwrightError:
    return LaunchwrightError(
        "lora.call.transfer",
        f"the {method} of a presigned URL failed: {message}",
        context={"method": method, **context},
    )


def check_scheme(url: str) -> None:
    if not url.startswith(("https://", "http://")):
        raise LaunchwrightError(
            "lora.call.transfer", "a presigned URL is HTTP or HTTPS", context={"method": "url"}
        )


def is_public(text: str) -> bool:
    """True for a global unicast address. The IPv4 address inside an IPv4-mapped, 6to4 or
    NAT64 address decides for it."""
    ip = ipaddress.ip_address(text.split("%", 1)[0])
    if isinstance(ip, ipaddress.IPv6Address):
        inner = ip.ipv4_mapped or ip.sixtofour
        if inner is None and ip in _NAT64:
            inner = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if inner is not None:
            ip = inner
    return ip.is_global and not ip.is_multicast


@dataclass(frozen=True)
class _Target:
    scheme: str
    host: str
    port: int
    path: str
    address: str


def _target(method: str, url: str, allow_private: bool) -> _Target:
    check_scheme(url)
    parts = urllib.parse.urlsplit(url)
    host = parts.hostname or ""
    port = parts.port or (443 if parts.scheme == "https" else 80)
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as error:
        raise transfer_error(method) from error
    found = [str(info[4][0]) for info in infos]
    if not allow_private and not all(is_public(address) for address in found):
        raise _refused(method, "the host has a private address", reason="private_address")
    path = parts.path or "/"
    query = f"{path}?{parts.query}" if parts.query else path
    return _Target(parts.scheme, host, port, query, found[0])


class _PinnedHttp(http.client.HTTPConnection):
    """Connects to the checked address, so DNS cannot change between the check and the connect."""

    def __init__(self, target: _Target, timeout: float) -> None:
        super().__init__(target.host, target.port, timeout=timeout)
        self.address = target.address

    def connect(self) -> None:
        self.sock = socket.create_connection((self.address, self.port), self.timeout)


class _PinnedHttps(http.client.HTTPSConnection):
    """``_PinnedHttp`` with TLS. The certificate check still uses the host name of the URL."""

    def __init__(self, target: _Target, timeout: float) -> None:
        super().__init__(target.host, target.port, timeout=timeout)
        self.address = target.address
        self.tls = ssl.create_default_context()

    def connect(self) -> None:
        sock = socket.create_connection((self.address, self.port), self.timeout)
        self.sock = self.tls.wrap_socket(sock, server_hostname=self.host)


def _send(
    method: str,
    target: _Target,
    timeout: float,
    body: Any = None,
    headers: dict[str, str] | None = None,
) -> tuple[http.client.HTTPConnection, http.client.HTTPResponse]:
    pinned = _PinnedHttps if target.scheme == "https" else _PinnedHttp
    conn = pinned(target, timeout)
    conn.request(method, target.path, body=body, headers=headers or {})
    response = conn.getresponse()
    if 300 <= response.status < 400:
        conn.close()
        raise _refused(method, "a redirect", reason="redirect", status=response.status)
    if response.status >= 400:
        conn.close()
        raise transfer_error(method, response.status)
    return conn, response


def _read_capped(response: http.client.HTTPResponse, max_bytes: int) -> bytes:
    length = response.getheader("Content-Length")
    if length is not None and length.isdigit() and int(length) > max_bytes:
        raise _refused("GET", f"the body is over {max_bytes} bytes", reason="too_large")
    chunks: list[bytes] = []
    size = 0
    while chunk := response.read(_CHUNK):
        size += len(chunk)
        if size > max_bytes:
            raise _refused("GET", f"the body is over {max_bytes} bytes", reason="too_large")
        chunks.append(chunk)
    return b"".join(chunks)


def get_blocking(
    url: str, timeout: float, max_bytes: int = MAX_BYTES, allow_private: bool = False
) -> bytes:
    target = _target("GET", url, allow_private)
    try:
        conn, response = _send("GET", target, timeout)
        try:
            return _read_capped(response, max_bytes)
        finally:
            conn.close()
    except (OSError, http.client.HTTPException) as error:
        raise transfer_error("GET") from error


def put_blocking(url: str, path: Path, timeout: float, allow_private: bool = False) -> None:
    """Stream ``path`` with its length. The store refuses a chunked body on a presigned PUT."""
    target = _target("PUT", url, allow_private)
    size = path.stat().st_size
    try:
        with path.open("rb") as body:
            conn, _ = _send("PUT", target, timeout, body, {"Content-Length": str(size)})
            conn.close()
    except (OSError, http.client.HTTPException) as error:
        raise transfer_error("PUT") from error


@dataclass(frozen=True)
class UrlBlobs:
    """The ``get`` and ``put`` of ``run_typed_train_call`` with one transfer timeout, one GET body
    cap and one private address rule."""

    timeout: float = TIMEOUT_SECONDS
    max_bytes: int = MAX_BYTES
    allow_private: bool = False

    @classmethod
    def of(cls, settings: LoraSettings) -> UrlBlobs:
        return cls(
            settings.transfer_timeout_seconds,
            settings.transfer_max_bytes,
            settings.transfer_allow_private,
        )

    async def get(self, url: str) -> bytes:
        return await asyncio.to_thread(
            get_blocking, url, self.timeout, self.max_bytes, self.allow_private
        )

    async def put(self, url: str, path: Path) -> None:
        await asyncio.to_thread(put_blocking, url, path, self.timeout, self.allow_private)


async def url_get(url: str) -> bytes:
    return await UrlBlobs().get(url)


async def url_put(url: str, path: Path) -> None:
    await UrlBlobs().put(url, path)

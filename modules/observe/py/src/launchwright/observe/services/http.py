"""A small HTTP layer for the drivers. Tests replace the transport with recorded fixtures."""

from __future__ import annotations

import asyncio
import urllib.error
import urllib.request
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from launchwright.kernel import LaunchwrightError, no_redirect_opener


@dataclass(frozen=True)
class HttpRequest:
    method: str
    url: str
    headers: dict[str, str]
    body: bytes


@dataclass(frozen=True)
class HttpResponse:
    status: int
    body: bytes


type Transport = Callable[[HttpRequest], Awaitable[HttpResponse]]

type SyncTransport = Callable[[HttpRequest], HttpResponse]
"""A blocking transport. The log drivers use it, because ``LogDriver.write`` is not async."""


#: Follows no redirect, so an API key in a header or the URL never reaches another host.
_OPENER = no_redirect_opener()


def _send(request: HttpRequest, timeout: float) -> HttpResponse:
    req = urllib.request.Request(
        request.url, data=request.body, headers=request.headers, method=request.method
    )
    try:
        with _OPENER.open(req, timeout=timeout) as res:
            return HttpResponse(res.status, res.read())
    except urllib.error.HTTPError as e:
        return HttpResponse(e.code, e.read())


def urllib_transport(timeout: float = 10.0) -> Transport:
    """The default transport: ``urllib`` in a worker thread."""

    async def send(request: HttpRequest) -> HttpResponse:
        return await asyncio.to_thread(_send, request, timeout)

    return send


def urllib_sync_transport(timeout: float = 10.0) -> SyncTransport:
    """The default blocking transport: ``urllib`` in the calling thread."""

    def send(request: HttpRequest) -> HttpResponse:
        return _send(request, timeout)

    return send


def _host(url: str) -> str:
    return urlsplit(url).netloc.rsplit("@", 1)[-1]


def _failed(code: str, driver: str, url: str) -> LaunchwrightError:
    host = _host(url)
    return LaunchwrightError(
        code, f"{driver}: request to {host} failed", context={"driver": driver, "host": host}
    )


async def post(
    transport: Transport, code: str, driver: str, url: str, headers: dict[str, str], body: bytes
) -> HttpResponse:
    """Send a POST. A network failure or a status outside 2xx raises ``LaunchwrightError(code)``.

    The message holds the host, the status and the start of the body, never a request header.
    """
    try:
        res = await transport(HttpRequest("POST", url, headers, body))
    except (OSError, urllib.error.URLError) as e:
        raise _failed(code, driver, url) from e
    return _checked(res, code, driver, url)


def post_sync(
    transport: SyncTransport,
    code: str,
    driver: str,
    url: str,
    headers: dict[str, str],
    body: bytes,
) -> HttpResponse:
    """The blocking form of ``post``, with the same errors."""
    try:
        res = transport(HttpRequest("POST", url, headers, body))
    except (OSError, urllib.error.URLError) as e:
        raise _failed(code, driver, url) from e
    return _checked(res, code, driver, url)


def _checked(res: HttpResponse, code: str, driver: str, url: str) -> HttpResponse:
    host = _host(url)
    if not 200 <= res.status < 300:
        text = res.body[:200].decode("utf-8", "replace")
        raise LaunchwrightError(
            code,
            f"{driver}: {host} answered {res.status}: {text}",
            context={"driver": driver, "host": host, "status": res.status},
        )
    return res

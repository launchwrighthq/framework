"""A small HTTP layer for the drivers. Tests replace the transport with recorded fixtures.

Each send goes through ``provider_request`` of the kernel. The default transports send with the
kernel ``urllib_send``, which follows no redirect.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from launchwright.kernel import (
    LaunchwrightError,
    ProviderCall,
    ProviderFetchInit,
    ProviderOptions,
    ProviderResponse,
    provider_request,
    provider_request_async,
    urllib_send,
)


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

_ANY_STATUS = tuple(range(300, 600))
"""Every status outside 2xx. ``provider_request`` returns it, and ``_checked`` gives the error
code of the driver."""


@dataclass(frozen=True)
class _Answer:
    status_code: int
    text: str
    headers: Mapping[str, str] = field(default_factory=dict)


def _send(request: HttpRequest, timeout: float) -> HttpResponse:
    init = ProviderFetchInit(request.method, request.headers, request.body, timeout)
    answer = urllib_send(request.url, init)
    return HttpResponse(answer.status_code, answer.text.encode("utf-8"))


def urllib_transport(timeout: float = 10.0) -> Transport:
    """The default transport: ``urllib`` in a worker thread. It follows no redirect."""

    async def send(request: HttpRequest) -> HttpResponse:
        return await asyncio.to_thread(_send, request, timeout)

    return send


def urllib_sync_transport(timeout: float = 10.0) -> SyncTransport:
    """The default blocking transport: ``urllib`` in the calling thread. It follows no redirect."""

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


def _request(method: str, url: str, init: ProviderFetchInit) -> HttpRequest:
    return HttpRequest(method, url, dict(init.headers), init.body or b"")


def _answer(res: HttpResponse) -> _Answer:
    return _Answer(res.status, res.body.decode("utf-8", "replace"))


def _post_call(url: str, headers: dict[str, str], body: bytes) -> ProviderCall:
    return ProviderCall(url=url, method="POST", headers=headers, body=body)


def _options(driver: str) -> ProviderOptions:
    return ProviderOptions(area="observe.http", supplier=driver, allow=_ANY_STATUS, expect="text")


async def post(
    transport: Transport, code: str, driver: str, url: str, headers: dict[str, str], body: bytes
) -> HttpResponse:
    """Send a POST. A network failure or a status outside 2xx raises ``LaunchwrightError(code)``.

    The message holds the host, the status and the start of the body, never a request header.
    """

    async def send(to: str, init: ProviderFetchInit) -> _Answer:
        return _answer(await transport(_request(init.method, to, init)))

    try:
        res = await provider_request_async(send, _post_call(url, headers, body), _options(driver))
    except LaunchwrightError as e:
        raise _failed(code, driver, url) from (e.__cause__ or e)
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

    def send(to: str, init: ProviderFetchInit) -> _Answer:
        return _answer(transport(_request(init.method, to, init)))

    try:
        res = provider_request(send, _post_call(url, headers, body), _options(driver))
    except LaunchwrightError as e:
        raise _failed(code, driver, url) from (e.__cause__ or e)
    return _checked(res, code, driver, url)


def _checked(res: ProviderResponse, code: str, driver: str, url: str) -> HttpResponse:
    host = _host(url)
    text: str = res.body
    if not 200 <= res.status < 300:
        raise LaunchwrightError(
            code,
            f"{driver}: {host} answered {res.status}: {text[:200]}",
            context={"driver": driver, "host": host, "status": res.status},
        )
    return HttpResponse(res.status, text.encode("utf-8"))

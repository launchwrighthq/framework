"""``create_app``: a FastAPI app that opens a dishka request scope per request."""

import ipaddress
from collections.abc import AsyncIterator, Callable, Sequence
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import Any

from dishka import AsyncContainer, Scope
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from launchwright.http.services.address import IpAddress, parse_ip
from launchwright.http.services.answers import http_error_answer
from launchwright.http.services.errors import HttpError
from launchwright.http.services.health import HealthMiddleware
from launchwright.http.services.metrics import CounterSink, RequestMetricsMiddleware
from launchwright.http.services.rate_register import check_rate_register
from launchwright.http.services.trace import TraceMiddleware, trusted_networks
from launchwright.http.settings import HttpSettings, expand_trusted_proxies
from launchwright.kernel import BootContext, Stamp, optional_import
from starlette.types import ASGIApp, Message, Receive, Send
from starlette.types import Scope as AsgiScope

Network = ipaddress.IPv4Network | ipaddress.IPv6Network


def _unmap(ip: IpAddress) -> IpAddress:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped
    return ip


def _within(ip: IpAddress, networks: Sequence[Network]) -> bool:
    return any(ip.version == n.version and ip in n for n in networks)


def client_ip(
    peer: str | None,
    forwarded_for: str | None,
    trusted: Sequence[Network],
    header: str | None = None,
    header_peers: Sequence[Network] = (),
) -> str | None:
    """The client address. ``header`` is the value of the client address header: it counts when
    the peer is in ``header_peers`` and it holds an address. Else walk ``X-Forwarded-For`` from
    the right through trusted proxies."""
    parsed = parse_ip(peer) if peer else None
    if parsed is None:
        return None
    current = _unmap(parsed)
    sent = parse_ip(header.strip()) if header and _within(current, header_peers) else None
    if sent is not None:
        return str(_unmap(sent))
    chain = [s.strip() for s in (forwarded_for or "").split(",") if s.strip()]
    while trusted and chain and _within(current, trusted):
        hop = parse_ip(chain.pop())
        if hop is None:
            break
        current = _unmap(hop)
    return str(current)


RELEASE_HEADER = "x-lw-release"
"""The release id of the server, on every answer."""
RELEASE_KEY = RELEASE_HEADER.encode("latin-1")


class RequestScopeMiddleware:
    """Opens a dishka REQUEST scope per HTTP request with the ``Request`` in its context.

    The scope sits in ``request.state.dishka_container``, where dishka's FastAPI ``inject``
    looks for it. It closes after the response is sent. Each answer gets ``x-lw-release`` with
    the release id of the container ``Stamp``.
    """

    def __init__(
        self, app: ASGIApp, container: AsyncContainer, settings: HttpSettings | None = None
    ) -> None:
        self.app = app
        self.container = container
        self.settings = settings
        self.trusted: list[Network] | None = None
        self.header: tuple[str, list[Network]] | None = None
        self.release: bytes | None = None

    async def _release(self) -> bytes:
        if self.release is None:
            self.release = (await self.container.get(Stamp)).release.encode("latin-1")
        return self.release

    async def _trusted(self) -> list[Network]:
        if self.trusted is None:
            settings = self.settings
            if settings is None:
                settings = await self.container.get(HttpSettings)
            self.trusted = trusted_networks(settings)
            named = settings.client_ip_header
            if named is not None:
                ranges = expand_trusted_proxies(named.peers)
                self.header = (named.name, [ipaddress.ip_network(r, strict=False) for r in ranges])
        return self.trusted

    async def __call__(self, scope: AsgiScope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope, receive)
        state = scope.setdefault("state", {})
        peer = scope["client"][0] if scope.get("client") else None
        trusted = await self._trusted()
        name, header_peers = self.header if self.header is not None else ("", [])
        state["client_ip"] = client_ip(
            peer,
            request.headers.get("x-forwarded-for"),
            trusted,
            request.headers.get(name) if name else None,
            header_peers,
        )
        release = await self._release()

        async def send_with_release(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [
                    (k, v) for k, v in message.get("headers", []) if k.lower() != RELEASE_KEY
                ]
                message = {**message, "headers": [*headers, (RELEASE_KEY, release)]}
            await send(message)

        async with self.container(
            context={Request: request}, scope=Scope.REQUEST
        ) as request_container:
            state["dishka_container"] = request_container
            await self.app(scope, receive, send_with_release)


def request_container(request: Request) -> AsyncContainer:
    """The dishka container of the current request scope."""
    container: AsyncContainer = request.state.dishka_container
    return container


async def observe_sink(container: AsyncContainer) -> Callable[[], CounterSink] | None:
    """The default metrics driver of the ``observe`` module, or None when the package is not
    installed or the container has no ``MetricsManager``."""
    observe = optional_import("launchwright.observe")
    if observe is None:
        return None
    kind = observe.MetricsManager
    if not (await container.get(BootContext)).has(kind):
        return None
    metrics = await container.get(kind)
    return lambda: metrics.driver()


def _checked_lifespan(
    container: AsyncContainer,
    inner: Callable[[Any], AbstractAsyncContextManager[Any]],
) -> Callable[[Any], AbstractAsyncContextManager[Any]]:
    """The lifespan of the app: the rate register check, then the lifespan the app had."""

    @asynccontextmanager
    async def lifespan(app: Any) -> AsyncIterator[Any]:
        await check_rate_register(app, container)
        async with inner(app) as state:
            yield state

    return lifespan


def create_app(
    container: AsyncContainer,
    *,
    app: FastAPI | None = None,
    settings: HttpSettings | None = None,
    version: bool = False,
) -> FastAPI:
    """Wire a FastAPI app to the container: a REQUEST scope per request and ``HttpError`` answers.

    The container must hold ``HttpProvider``, which declares ``Request`` in the REQUEST scope and
    gives ``HttpSettings`` and the ``RateStore``. ``settings`` replaces the container settings.
    ``version=True`` adds ``GET /version``, which answers the stamp. When ``launchwright.observe``
    imports and the container gives its ``MetricsManager``, each request counts as
    ``http.requests`` on the default metrics driver. ``GET <http.health.path>`` answers the
    checks of the kernel ``HealthRegistry`` unless ``http.health.enabled`` is false. Each request
    runs inside its trace (``TraceMiddleware``), and each answer gets ``x-request-id``. When the app
    starts, the rate register check refuses an inline ``rate_limit`` that counts in process
    memory in a deployed environment, with ``kernel.driver.local``.
    """
    fastapi = app or FastAPI()
    fastapi.state.dishka_container = container
    fastapi.add_middleware(RequestScopeMiddleware, container=container, settings=settings)
    fastapi.add_middleware(RequestMetricsMiddleware, source=lambda: observe_sink(container))
    fastapi.add_middleware(HealthMiddleware, container=container, settings=settings)
    fastapi.add_middleware(TraceMiddleware, container=container, settings=settings)
    fastapi.add_exception_handler(HttpError, http_error_answer)
    fastapi.router.lifespan_context = _checked_lifespan(container, fastapi.router.lifespan_context)
    if version:
        fastapi.add_api_route(VERSION_PATH, _version, methods=["GET"], include_in_schema=False)
    return fastapi


VERSION_PATH = "/version"


async def _version(request: Request) -> JSONResponse:
    """``GET /version``: the stamp of the running code, public and never cached."""
    stamp = await request_container(request).get(Stamp)
    return JSONResponse(stamp.section(), headers={"cache-control": "no-store"})

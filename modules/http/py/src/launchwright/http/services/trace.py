"""The trace of each request, as the TS ``buildHonoApp`` does it.

``TraceMiddleware`` reads ``traceparent`` and ``x-request-id`` from a trusted peer, runs the
request inside the trace of the kernel (``use_trace``), and answers with ``x-request-id``.
"""

from __future__ import annotations

import ipaddress
from collections.abc import Sequence

from dishka import AsyncContainer
from launchwright.http.services.address import parse_ip
from launchwright.http.settings import HttpSettings, expand_trusted_proxies
from launchwright.kernel import TraceContext, start_trace, use_trace
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Send
from starlette.types import Scope as AsgiScope

Network = ipaddress.IPv4Network | ipaddress.IPv6Network

REQUEST_ID_HEADER = "x-request-id"
"""The request id header, on each request from a trusted peer and on each answer."""
TRACEPARENT_HEADER = "traceparent"
"""The W3C trace context header."""
_REQUEST_ID_KEY = REQUEST_ID_HEADER.encode("latin-1")


def trusted_networks(settings: HttpSettings) -> list[Network]:
    """The ranges of ``trusted_proxies``, with each preset expanded."""
    return [
        ipaddress.ip_network(p, strict=False)
        for p in expand_trusted_proxies(settings.trusted_proxies)
    ]


def _peer_in(peer: str | None, trusted: Sequence[Network]) -> bool:
    ip = parse_ip(peer) if peer else None
    if ip is None:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return any(ip.version == n.version and ip in n for n in trusted)


def request_trace(
    headers: Headers, peer: str | None, accept: str, trusted: Sequence[Network]
) -> TraceContext:
    """The trace of one request. A peer that ``accept`` trusts continues its ``traceparent``
    and keeps its ``x-request-id``. Any other request starts a new trace and a new request id."""
    if accept == "always" or (accept == "proxy" and _peer_in(peer, trusted)):
        return start_trace(
            headers.get(TRACEPARENT_HEADER),
            headers.get(REQUEST_ID_HEADER),
            new_request_id=True,
        )
    return start_trace(new_request_id=True)


class TraceMiddleware:
    """Runs each HTTP request inside its trace and adds ``x-request-id`` to the answer.

    ``create_app`` adds it last, so it wraps the health answer and the request scope too.
    """

    def __init__(
        self, app: ASGIApp, container: AsyncContainer, settings: HttpSettings | None = None
    ) -> None:
        self.app = app
        self.container = container
        self.settings = settings
        self.rules: tuple[str, list[Network]] | None = None

    async def _rules(self) -> tuple[str, list[Network]]:
        if self.rules is None:
            settings = self.settings
            if settings is None:
                settings = await self.container.get(HttpSettings)
            self.rules = (settings.trace.accept, trusted_networks(settings))
        return self.rules

    async def __call__(self, scope: AsgiScope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        accept, trusted = await self._rules()
        peer = scope["client"][0] if scope.get("client") else None
        trace = request_trace(Headers(scope=scope), peer, accept, trusted)
        request_id = (trace.request_id or "").encode("latin-1")

        async def send_with_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                if request_id and all(k.lower() != _REQUEST_ID_KEY for k, _ in headers):
                    message = {**message, "headers": [*headers, (_REQUEST_ID_KEY, request_id)]}
            await send(message)

        with use_trace(trace):
            await self.app(scope, receive, send_with_id)

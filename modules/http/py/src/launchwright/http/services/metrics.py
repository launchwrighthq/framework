"""The request counter ``http.requests``, as ``services/metrics.mts`` counts it.

Each answered request counts 1 with the tags ``route``, ``method`` and ``status_class``, the
series that the ``monitoring`` rule ``HighHttpErrorRate`` reads. The route is the path pattern,
so an id in the URL is never a tag value.
"""

import re
from collections.abc import Awaitable, Callable
from typing import Protocol

from fastapi import FastAPI
from starlette.types import ASGIApp, Message, Receive, Send
from starlette.types import Scope as AsgiScope

REQUESTS_METRIC = "http.requests"
"""The name of the request counter in the ``monitoring`` metric catalogue."""

UNMATCHED = "unmatched"
"""The ``route`` tag of a request that no route matched."""

_PARAM = re.compile(r"\{([^}:]+)(?::[^}]*)?\}")


class CounterSink(Protocol):
    """The counter part of a metrics driver, such as an ``observe`` metrics driver."""

    def counter(self, name: str, value: float = 1, tags: dict[str, str] | None = None) -> None: ...


type SinkSource = Callable[[], Awaitable[Callable[[], CounterSink] | None]]
"""Gives the sink function at the first request, or None when the app counts nothing."""


def status_class(status: int) -> str:
    """The status class tag: ``2xx``, ``3xx``, ``4xx`` or ``5xx``."""
    return f"{status // 100}xx"


def route_pattern(scope: AsgiScope) -> str:
    """The path pattern of the matched route, ``{name}`` written as ``:name``, else
    ``unmatched``."""
    path = getattr(scope.get("route"), "path", None)
    return _PARAM.sub(r":\1", path) if isinstance(path, str) else UNMATCHED


class RequestMetricsMiddleware:
    """Counts each HTTP request as ``http.requests``. ``source`` runs once, at the first
    request. A request that ends in an exception with no answer counts ``5xx``."""

    def __init__(self, app: ASGIApp, source: SinkSource) -> None:
        self.app = app
        self.source = source
        self.sink: Callable[[], CounterSink] | None = None
        self.resolved = False

    async def _sink(self) -> Callable[[], CounterSink] | None:
        if not self.resolved:
            self.sink = await self.source()
            self.resolved = True
        return self.sink

    async def __call__(self, scope: AsgiScope, receive: Receive, send: Send) -> None:
        sink = await self._sink() if scope["type"] == "http" else None
        if sink is None:
            await self.app(scope, receive, send)
            return
        status = 500

        async def send_status(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
            await send(message)

        try:
            await self.app(scope, receive, send_status)
        finally:
            tags = {
                "route": route_pattern(scope),
                "method": str(scope["method"]),
                "status_class": status_class(status),
            }
            sink().counter(REQUESTS_METRIC, 1, tags)


def install_metrics(app: FastAPI, sink: Callable[[], CounterSink]) -> FastAPI:
    """Count each request of ``app`` as ``http.requests``. ``sink`` gives the sink at call time,
    for example ``lambda: metrics.driver()``. ``create_app`` installs it by itself."""

    async def given() -> Callable[[], CounterSink]:
        return sink

    app.add_middleware(RequestMetricsMiddleware, source=given)
    return app

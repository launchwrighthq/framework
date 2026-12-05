"""A host client on the broker HTTP app in process, with a fake store behind the presigned URLs."""

from __future__ import annotations

from urllib.parse import parse_qs, urlsplit

import httpx
from dishka import Provider, Scope, make_async_container, provide
from launchwright.storage import FakeStorageDriver

from ..agent.services.client import HttpBrokerClient
from ..broker.services.app import create_broker_app
from ..broker.services.broker import Broker

BROKER_URL = "http://broker.test"


class FakeStorageUrls:
    """Answers the presigned GET and PUT URLs of a ``FakeStorageDriver``. A request whose method
    differs from the method of its URL answers 403. ``refuse`` set to a status answers it to every
    request. ``gets`` and ``puts`` list the keys, and ``authorized`` counts the requests that
    carried an ``Authorization`` header."""

    def __init__(self, store: FakeStorageDriver) -> None:
        self.store = store
        self.gets: list[str] = []
        self.puts: list[str] = []
        self.authorized = 0
        self.refuse: int | None = None
        self.transport = httpx.MockTransport(self._answer)

    def _answer(self, request: httpx.Request) -> httpx.Response:
        if "authorization" in request.headers:
            self.authorized += 1
        if self.refuse is not None:
            return httpx.Response(self.refuse)
        parts = urlsplit(str(request.url))
        if parse_qs(parts.query).get("X-Fake-Method") != [request.method]:
            return httpx.Response(403)
        key = parts.path.removeprefix("/")
        if request.method == "PUT":
            self.puts.append(key)
            self.store.put(key, request.content)
            return httpx.Response(200)
        self.gets.append(key)
        body = self.store.get(key)
        return httpx.Response(404) if body is None else httpx.Response(200, content=body)


class _BrokerOnly(Provider):
    scope = Scope.APP

    def __init__(self, broker: Broker) -> None:
        super().__init__()
        self._broker = broker

    @provide
    def broker(self) -> Broker:
        return self._broker


def broker_client(broker: Broker, token: str, urls: FakeStorageUrls) -> HttpBrokerClient:
    """A host client with ``token`` on the broker app of ``broker``, over the ASGI transport."""
    app = create_broker_app(make_async_container(_BrokerOnly(broker)))
    return HttpBrokerClient(
        BROKER_URL,
        token,
        transport=httpx.ASGITransport(app=app),
        storage_transport=urls.transport,
    )

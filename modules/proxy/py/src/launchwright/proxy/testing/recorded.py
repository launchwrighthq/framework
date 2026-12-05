"""Recorded HTTP answers for driver tests, on respx. Needs the ``respx`` package.

The fixture files are shared with the TS tests: ``{"routes": [{method, url, status, body|text}]}``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import httpx
import respx
from launchwright.proxy.drivers.proxy.contract import Proxy


def answer(a: Mapping[str, Any]) -> httpx.Response:
    """The httpx response of a recorded answer."""
    if "text" in a:
        return httpx.Response(a["status"], text=a["text"], headers={"content-type": "text/html"})
    if "body" in a:
        return httpx.Response(a["status"], json=a["body"])
    return httpx.Response(a["status"])


def recorded(routes: Sequence[Mapping[str, Any]]) -> tuple[httpx.AsyncClient, respx.Router]:
    """An httpx client whose requests the recorded routes answer. The query order does not
    matter. A request without a route fails the test."""
    router = respx.Router(assert_all_called=False)
    for r in routes:
        router.route(method=r["method"], url=r["url"]).mock(return_value=answer(r))
    return httpx.AsyncClient(transport=httpx.MockTransport(router.async_handler)), router


def override(router: respx.Router, method: str, url: str, a: Mapping[str, Any]) -> None:
    """Replace the answer of one route."""
    router.route(method=method, url=url).mock(return_value=answer(a))


def recorded_probe(probe_url: str, gateway_exit: str) -> Any:
    """A probe fetch that answers ``{"ip": <exit of the proxy, or gateway_exit>}``."""

    async def fetch(url: str, proxy: Proxy, timeout: float) -> httpx.Response:
        if url != probe_url:
            raise httpx.ConnectError(f"no recorded probe for {url}")
        return httpx.Response(200, json={"ip": proxy.exit_ip or gateway_exit})

    return fetch

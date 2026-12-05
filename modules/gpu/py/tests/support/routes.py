"""Hand-written provider replies for respx. An unmatched request fails the test."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import respx

ROUTES = Path(__file__).resolve().parents[3] / "fixtures" / "routes"

Recorded = Callable[[str], respx.MockRouter]


def _response(spec: dict[str, Any]) -> httpx.Response:
    headers = spec.get("headers", {})
    if "json" in spec:
        return httpx.Response(spec["status"], headers=headers, json=spec["json"])
    return httpx.Response(spec["status"], headers=headers, text=spec.get("text", ""))


def _replay(specs: list[dict[str, Any]]) -> Callable[[httpx.Request], httpx.Response]:
    """Give the replies in order, then repeat the last one."""
    queue = list(specs)

    def reply(request: httpx.Request) -> httpx.Response:
        spec = queue.pop(0) if len(queue) > 1 else queue[0]
        return _response(spec)

    return reply


def route_loader(router: respx.MockRouter) -> Recorded:
    """``load("vast.json")`` adds the routes of a file in ``fixtures/routes`` to ``router``."""

    def load(name: str) -> respx.MockRouter:
        spec = json.loads((ROUTES / name).read_text())
        for route in spec["routes"]:
            if "url_prefix" in route:
                pattern = router.route(method=route["method"], url__startswith=route["url_prefix"])
            else:
                pattern = router.route(method=route["method"], url=route["url"])
            pattern.mock(side_effect=_replay(route["responses"]))
        return router

    return load

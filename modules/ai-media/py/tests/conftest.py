"""Shared fixtures: recorded HTTP replies through respx. An unmatched request fails the test."""

from __future__ import annotations

import base64
import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"

Recorded = Callable[[str], respx.MockRouter]


def _response(spec: dict[str, Any]) -> httpx.Response:
    headers = spec.get("headers", {})
    if "json" in spec:
        return httpx.Response(spec["status"], headers=headers, json=spec["json"])
    if "base64" in spec:
        return httpx.Response(
            spec["status"], headers=headers, content=base64.b64decode(spec["base64"])
        )
    return httpx.Response(spec["status"], headers=headers, text=spec.get("text", ""))


def _replay(specs: list[dict[str, Any]]) -> Callable[[httpx.Request], httpx.Response]:
    """Give the replies in order, then repeat the last one."""
    queue = list(specs)

    def reply(request: httpx.Request) -> httpx.Response:
        spec = queue.pop(0) if len(queue) > 1 else queue[0]
        return _response(spec)

    return reply


@pytest.fixture
def recorded() -> Iterator[Recorded]:
    """``recorded("stt-openai.json")`` adds the routes of a file in ``fixtures/http``."""
    with respx.mock(assert_all_called=False, assert_all_mocked=True) as router:

        def load(name: str) -> respx.MockRouter:
            spec = json.loads((FIXTURES / "http" / name).read_text())
            for route in spec["routes"]:
                router.route(
                    method=route["method"], url=route["url"], **route.get("match", {})
                ).mock(side_effect=_replay(route["responses"]))
            return router

        yield load

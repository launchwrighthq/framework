"""Recorded HTTP of ``fixtures/http`` (format 1 of the testing module) through respx.

Each exchange answers one request with the same method and URL. A request that matches no unused
exchange fails the test.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"


@dataclass
class Recording:
    exchanges: list[dict[str, Any]]
    requests: list[httpx.Request] = field(default_factory=list)

    def answer(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        for index, exchange in enumerate(self.exchanges):
            asked = exchange["request"]
            if asked["method"] == request.method and httpx.URL(asked["url"]) == request.url:
                reply = self.exchanges.pop(index)["response"]
                body = reply.get("body") or ""
                return httpx.Response(reply["status"], headers=reply.get("headers", {}), text=body)
        raise AssertionError(f"no recorded exchange for {request.method} {request.url}")


Recorded = Callable[[str], Recording]


@pytest.fixture
def recorded() -> Iterator[Recorded]:
    """``recorded("huggingface/gated-set.json")`` serves every request from that file."""
    with respx.mock(assert_all_called=False, assert_all_mocked=True) as router:

        def load(name: str) -> Recording:
            spec = json.loads((FIXTURES / "http" / name).read_text(encoding="utf-8"))
            recording = Recording(list(spec["exchanges"]))
            router.route().mock(side_effect=recording.answer)
            return recording

        yield load

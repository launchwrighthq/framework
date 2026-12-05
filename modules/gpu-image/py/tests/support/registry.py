"""Recorded registry replies from ``fixtures/registry``. An unmatched request fails the test."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from launchwright.gpu_image import HttpReply
from launchwright.kernel import ProviderFetchInit

REGISTRY = Path(__file__).resolve().parents[3] / "fixtures" / "registry"


@dataclass
class Sent:
    method: str
    url: str
    headers: dict[str, str]


@dataclass
class RecordedFetch:
    """A kernel send function that answers from the routes of one fixture file and records each
    request."""

    routes: list[dict[str, Any]]
    sent: list[Sent] = field(default_factory=list)

    def __call__(self, url: str, init: ProviderFetchInit) -> HttpReply:
        self.sent.append(Sent(init.method, url, dict(init.headers)))
        bare = url.split("?", 1)[0]
        bearer = init.headers.get("Authorization", "").startswith("Bearer ")
        for route in self.routes:
            if (route["method"], route["url"], route["bearer"]) == (init.method, bare, bearer):
                spec = route["responses"][0]
                text = json.dumps(spec["json"]) if "json" in spec else ""
                return HttpReply(spec["status"], spec.get("headers", {}), text)
        raise AssertionError(f"no recorded reply for {init.method} {bare} (bearer {bearer})")


def recorded(name: str = "ghcr.json") -> RecordedFetch:
    return RecordedFetch(json.loads((REGISTRY / name).read_text())["routes"])

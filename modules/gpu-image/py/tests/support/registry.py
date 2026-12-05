"""Recorded registry replies from ``fixtures/registry``. An unmatched request fails the test."""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from launchwright.gpu_image import HttpReply

REGISTRY = Path(__file__).resolve().parents[3] / "fixtures" / "registry"


@dataclass
class Sent:
    method: str
    url: str
    headers: dict[str, str]


@dataclass
class RecordedFetch:
    """Answers a request from the routes of one fixture file and records each request."""

    routes: list[dict[str, Any]]
    sent: list[Sent] = field(default_factory=list)

    def __call__(self, method: str, url: str, headers: Mapping[str, str]) -> HttpReply:
        self.sent.append(Sent(method, url, dict(headers)))
        bare = url.split("?", 1)[0]
        bearer = headers.get("Authorization", "").startswith("Bearer ")
        for route in self.routes:
            if (route["method"], route["url"], route["bearer"]) == (method, bare, bearer):
                spec = route["responses"][0]
                body = json.dumps(spec["json"]).encode() if "json" in spec else b""
                return HttpReply(spec["status"], spec.get("headers", {}), body)
        raise AssertionError(f"no recorded reply for {method} {bare} (bearer {bearer})")


def recorded(name: str = "ghcr.json") -> RecordedFetch:
    return RecordedFetch(json.loads((REGISTRY / name).read_text())["routes"])

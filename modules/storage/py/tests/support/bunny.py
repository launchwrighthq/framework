"""An httpx transport that answers as the Bunny Storage API does, from the recorded responses.

It keeps the files in memory and records each request. TS twin: ``emulateBunny`` in
``ts/tests/support/emulators.mts``.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import httpx

FIXTURE = Path(__file__).resolve().parents[3] / "fixtures" / "bunny" / "responses.json"
BUNNY: dict[str, Any] = json.loads(FIXTURE.read_text("utf-8"))


def _json(reply: dict[str, Any]) -> httpx.Response:
    return httpx.Response(reply["status"], json=reply["body"])


@dataclass
class BunnyEmulator:
    zone: str
    access_key: str
    host: str = "https://storage.bunnycdn.com"
    files: dict[str, tuple[bytes, str]] = field(default_factory=dict)
    calls: list[httpx.Request] = field(default_factory=list)

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self.handle))

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        if request.headers.get("accesskey") != self.access_key:
            return _json(BUNNY["unauthorized"])
        zone_base = f"{self.host}/{self.zone}/"
        url = str(request.url)
        if not url.startswith(zone_base):
            return _json(BUNNY["notFound"])
        path = unquote(url[len(zone_base) :])
        if request.method == "PUT":
            content_type = request.headers.get("content-type", "application/octet-stream")
            self.files[path] = (request.content, content_type)
            return _json(BUNNY["put"])
        if request.method == "DELETE":
            if self.files.pop(path, None) is None:
                return _json(BUNNY["notFound"])
            return _json(BUNNY["delete"])
        if path == "" or path.endswith("/"):
            return self._listing(path)
        found = self.files.get(path)
        if found is None:
            return _json(BUNNY["notFound"])
        return httpx.Response(200, content=found[0], headers={"content-type": found[1]})

    def _listing(self, path: str) -> httpx.Response:
        template = next(e for e in BUNNY["list"]["body"] if not e["IsDirectory"])
        names: dict[str, dict[str, Any]] = {}
        for key, (data, _) in self.files.items():
            if not key.startswith(path):
                continue
            rest = key[len(path) :]
            folder = "/" in rest
            name = rest.split("/", 1)[0]
            names[name] = {
                **template,
                "Path": f"/{self.zone}/{path}",
                "ObjectName": name,
                "IsDirectory": folder,
                "Length": 0 if folder else len(data),
                "Checksum": None if folder else template["Checksum"],
            }
        if not names and path != "":
            return _json(BUNNY["notFound"])
        return httpx.Response(200, json=list(names.values()))

"""Recorded HTTP: one JSON format that the TS and the Python side both read."""

from __future__ import annotations

import difflib
import json
from pathlib import Path
from typing import Any, Literal

import httpx
from launchwright.kernel import LaunchwrightError
from launchwright.testing.services.guards import fixture_path
from pydantic import BaseModel, ValidationError

Body = str | dict[str, Any] | list[Any] | None


class HttpRequest(BaseModel):
    method: str
    url: str
    headers: dict[str, str] = {}
    body: Body = None


class HttpResponse(BaseModel):
    status: int
    headers: dict[str, str] = {}
    body: Body = None


class HttpExchange(BaseModel):
    request: HttpRequest
    response: HttpResponse


class HttpRecording(BaseModel):
    format: Literal[1]
    driver: str
    recorded: str
    exchanges: list[HttpExchange]


def _same_body(recorded: Body, content: bytes) -> bool:
    if recorded is None:
        return True
    if isinstance(recorded, str):
        return content.decode("utf-8", "replace") == recorded
    try:
        return bool(json.loads(content) == recorded)
    except ValueError:
        return False


def _encode(body: Body) -> bytes:
    if body is None:
        return b""
    if isinstance(body, str):
        return body.encode()
    return json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode()


class RecordedTransport(httpx.MockTransport):
    """An ``httpx.MockTransport`` that answers from a recording, each exchange once."""

    def __init__(self, recording: HttpRecording, source: str) -> None:
        self._exchanges = recording.exchanges
        self._used = [False] * len(recording.exchanges)
        self._source = source
        super().__init__(self._answer)

    def remaining(self) -> int:
        """The number of exchanges that no request has used yet."""
        return self._used.count(False)

    def _answer(self, request: httpx.Request) -> httpx.Response:
        content = request.read()
        for index, exchange in enumerate(self._exchanges):
            recorded = exchange.request
            if (
                not self._used[index]
                and recorded.method.upper() == request.method
                and httpx.URL(recorded.url) == request.url
                and _same_body(recorded.body, content)
            ):
                self._used[index] = True
                response = exchange.response
                return httpx.Response(
                    response.status, headers=response.headers, content=_encode(response.body)
                )
        raise LaunchwrightError("testing.http", self._unmatched(request, content))

    def _unmatched(self, request: httpx.Request, content: bytes) -> str:
        asked = f"{request.method} {request.url}"
        unused = [e for i, e in enumerate(self._exchanges) if not self._used[i]]
        if not unused:
            return (
                f"Request {asked} has no exchange left in {self._source}: every exchange is used. "
                "Record the case again."
            )
        closest = max(
            unused,
            key=lambda e: difflib.SequenceMatcher(
                None, asked, f"{e.request.method.upper()} {e.request.url}"
            ).ratio(),
        )
        named = f"{closest.request.method.upper()} {closest.request.url}"
        body = (
            " (the body differs)"
            if named == asked and not _same_body(closest.request.body, content)
            else ""
        )
        return (
            f"Request {asked} matches no unused exchange in {self._source}; "
            f"closest: {named}{body}. Fix the request or record the case again."
        )


def recorded_http(path: Path | str) -> RecordedTransport:
    """Load a recording. A relative path starts at the module root of the running test."""
    file = fixture_path(Path(path))
    try:
        recording = HttpRecording.model_validate_json(file.read_bytes())
    except (OSError, ValidationError) as error:
        raise LaunchwrightError(
            "testing.http", f"{file} is not a recorded HTTP file of format 1: {error}"
        ) from error
    return RecordedTransport(recording, str(file))

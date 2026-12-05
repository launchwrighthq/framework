"""The HTTP layer of the httpx drivers: one request with a timeout, error mapping, and SSE."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any

import httpx

from .errors import LlmError, as_llm_error, kind_of_status, retry_after_ms_of, retry_delay_of
from .types import DriverProfile


def join_url(base: str, path: str) -> str:
    """Joins a base URL and a path with one ``/``."""
    return f"{base.rstrip('/')}/{path.lstrip('/')}"


@dataclass
class HttpCall:
    driver: str
    profile: DriverProfile
    url: str
    model: str | None = None
    method: str = "POST"
    headers: dict[str, str] | None = None
    json_body: Any = None
    files: Any = None
    data: dict[str, str] | None = None


def _client(profile: DriverProfile) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=profile.transport, timeout=profile.timeout_ms / 1000)


async def _raise_for(call: HttpCall, res: httpx.Response) -> None:
    if res.is_success:
        return
    text = (await res.aread()).decode(errors="replace")
    retry = retry_after_ms_of(dict(res.headers))
    if retry is None:
        retry = retry_delay_of(text)
    raise LlmError(
        kind_of_status(res.status_code, text),
        f"{call.driver} answered HTTP {res.status_code}: {text[:300]}",
        status=res.status_code,
        retry_after_ms=retry,
        driver=call.driver,
        profile=call.profile.name,
        model=call.model,
    )


def _request(client: httpx.AsyncClient, call: HttpCall) -> httpx.Request:
    return client.build_request(
        call.method,
        call.url,
        headers=call.headers,
        json=call.json_body,
        files=call.files,
        data=call.data,
    )


async def send(call: HttpCall) -> httpx.Response:
    """Sends one request and reads the whole body. A non-2xx status raises LlmError."""
    try:
        async with _client(call.profile) as client:
            res = await client.send(_request(client, call))
            await res.aread()
    except httpx.TimeoutException as exc:
        raise LlmError(
            "timeout",
            f"{call.driver} did not answer within {call.profile.timeout_ms} ms",
            driver=call.driver,
            profile=call.profile.name,
            model=call.model,
        ) from exc
    except httpx.HTTPError as exc:
        raise as_llm_error(
            exc, driver=call.driver, profile=call.profile.name, model=call.model
        ) from exc
    await _raise_for(call, res)
    return res


async def send_json(call: HttpCall) -> Any:
    """Sends one request and parses the JSON answer. A body that is not JSON is ``malformed``."""
    res = await send(call)
    try:
        return res.json()
    except ValueError as exc:
        raise LlmError(
            "malformed",
            f"{call.driver} answered with a body that is not JSON: {res.text[:200]}",
            driver=call.driver,
            profile=call.profile.name,
            model=call.model,
        ) from exc


@dataclass
class SseEvent:
    event: str
    data: str


@asynccontextmanager
async def stream(call: HttpCall) -> AsyncIterator[AsyncIterator[SseEvent]]:
    """Opens a streamed request and gives its server-sent events. A non-2xx raises LlmError."""
    try:
        async with _client(call.profile) as client:
            res = await client.send(_request(client, call), stream=True)
            try:
                await _raise_for(call, res)
                yield _events(res)
            finally:
                await res.aclose()
    except httpx.TimeoutException as exc:
        raise LlmError(
            "timeout",
            f"{call.driver} did not answer within {call.profile.timeout_ms} ms",
            driver=call.driver,
            profile=call.profile.name,
            model=call.model,
        ) from exc
    except httpx.HTTPError as exc:
        raise as_llm_error(
            exc, driver=call.driver, profile=call.profile.name, model=call.model
        ) from exc


async def _events(res: httpx.Response) -> AsyncIterator[SseEvent]:
    event, data = "", list[str]()
    async for line in res.aiter_lines():
        line = line.rstrip("\r")
        if line == "":
            if data:
                yield SseEvent(event, "\n".join(data))
            event, data = "", []
        elif line.startswith("data:"):
            data.append(line[5:].removeprefix(" "))
        elif line.startswith("event:"):
            event = line[6:].strip()
    if data:
        yield SseEvent(event, "\n".join(data))


def event_json(e: SseEvent, driver: str) -> Any:
    """The JSON of one SSE data line. A bad line raises ``malformed``."""
    try:
        return json.loads(e.data)
    except ValueError as exc:
        raise LlmError(
            "malformed",
            f"{driver} sent a stream event that is not JSON: {e.data[:200]}",
            driver=driver,
        ) from exc

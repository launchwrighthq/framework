"""The HTTP layer of the httpx drivers: one request through the kernel, error mapping, and SSE."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any

import httpx
from launchwright.kernel import (
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    ProviderResponse,
    StreamAnswer,
    client_send,
    client_stream,
    provider_request_async,
    provider_stream,
)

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


_AREA = "llm.http."
"""The code prefix of the kernel errors: a request that got no answer."""

_NOT_OK = tuple(range(300, 600))
"""The 3xx, 4xx and 5xx statuses. The kernel returns them, and ``_raise_for`` maps each one."""


def _client(profile: DriverProfile) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=profile.transport, timeout=profile.timeout_ms / 1000)


def _facts(call: HttpCall) -> dict[str, Any]:
    return {"driver": call.driver, "profile": call.profile.name, "model": call.model}


def _provider_call(call: HttpCall) -> ProviderCall:
    """The kernel request of ``call``. httpx encodes the JSON or multipart body and its type."""
    built = httpx.Request(
        call.method, call.url, json=call.json_body, files=call.files, data=call.data
    )
    headers = dict(call.headers or {})
    if "content-type" in built.headers:
        headers.setdefault("content-type", built.headers["content-type"])
    body = built.read()
    return ProviderCall(call.url, call.method, headers, body if body else None)


def _options(call: HttpCall) -> ProviderOptions:
    return ProviderOptions(
        area=_AREA.rstrip("."),
        supplier=call.driver,
        allow=_NOT_OK,
        expect="text",
        accept="*/*",
        timeout_ms=call.profile.timeout_ms,
    )


def _transport_error(call: HttpCall, error: LaunchwrightError) -> LlmError:
    """The LlmError of a request that got no answer: a timeout, or ``as_llm_error`` of the cause."""
    cause = error.__cause__ or error
    if isinstance(cause, httpx.TimeoutException):
        return LlmError(
            "timeout",
            f"{call.driver} did not answer within {call.profile.timeout_ms} ms",
            **_facts(call),
        )
    return as_llm_error(cause, **_facts(call))


def _raise_for(call: HttpCall, status: int, headers: Mapping[str, str], text: str) -> None:
    if 200 <= status < 300:
        return
    retry = retry_after_ms_of(dict(headers))
    if retry is None:
        retry = retry_delay_of(text)
    raise LlmError(
        kind_of_status(status, text),
        f"{call.driver} answered HTTP {status}: {text[:300]}",
        status=status,
        retry_after_ms=retry,
        **_facts(call),
    )


async def send(call: HttpCall) -> ProviderResponse:
    """Sends one request through the kernel ``provider_request_async`` and reads the body as
    text. A redirect is never followed. A non-2xx status raises LlmError."""
    try:
        async with _client(call.profile) as client:
            res = await provider_request_async(
                client_send(client), _provider_call(call), _options(call)
            )
    except LaunchwrightError as exc:
        if not exc.code.startswith(_AREA):
            raise
        raise _transport_error(call, exc) from exc
    _raise_for(call, res.status, res.headers, res.body)
    return res


async def send_json(call: HttpCall) -> Any:
    """Sends one request and parses the JSON answer. A body that is not JSON is ``malformed``."""
    res = await send(call)
    try:
        return json.loads(res.body)
    except ValueError as exc:
        raise LlmError(
            "malformed",
            f"{call.driver} answered with a body that is not JSON: {res.body[:200]}",
            **_facts(call),
        ) from exc


@dataclass
class SseEvent:
    event: str
    data: str


@asynccontextmanager
async def stream(call: HttpCall) -> AsyncIterator[AsyncIterator[SseEvent]]:
    """Opens a streamed request through the kernel ``provider_stream`` and gives its server-sent
    events. A redirect is never followed. A non-2xx raises LlmError."""
    try:
        async with (
            _client(call.profile) as client,
            provider_stream(client_stream(client), _provider_call(call), _options(call)) as res,
        ):
            if not 200 <= res.status_code < 300:
                text = (await res.aread()).decode(errors="replace")
                _raise_for(call, res.status_code, res.headers, text)
            yield _events(res)
    except LaunchwrightError as exc:
        if not exc.code.startswith(_AREA):
            raise
        raise _transport_error(call, exc) from exc
    except httpx.TimeoutException as exc:
        raise LlmError(
            "timeout",
            f"{call.driver} did not answer within {call.profile.timeout_ms} ms",
            **_facts(call),
        ) from exc
    except httpx.HTTPError as exc:
        raise as_llm_error(exc, **_facts(call)) from exc


async def _events(res: StreamAnswer) -> AsyncIterator[SseEvent]:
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

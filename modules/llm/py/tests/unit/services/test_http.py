from collections.abc import Callable
from typing import Any

import httpx
import pytest
from launchwright.llm.services.errors import LlmError
from launchwright.llm.services.http import HttpCall, send_json, stream
from launchwright.llm.services.types import DriverProfile

URL = "https://api.example.com/v1/chat/completions"


def call_with(
    handler: Callable[[httpx.Request], httpx.Response],
    json_body: Any = None,
    files: Any = None,
    data: dict[str, str] | None = None,
) -> HttpCall:
    profile = DriverProfile("p", timeout_ms=5_000, transport=httpx.MockTransport(handler))
    return HttpCall(
        driver="openai", profile=profile, url=URL, json_body=json_body, files=files, data=data
    )


async def test_refuses_a_redirect_and_sends_one_request() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(302, headers={"location": "https://other.example/"})

    with pytest.raises(LlmError) as caught:
        await send_json(call_with(handler, json_body={"a": 1}))
    assert caught.value.status == 302
    assert seen == [URL]


async def test_sends_a_json_body_and_parses_the_json_answer() -> None:
    bodies: list[tuple[str, bytes]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append((request.headers["content-type"], request.content))
        return httpx.Response(200, json={"id": "x"})

    assert await send_json(call_with(handler, json_body={"a": 1})) == {"id": "x"}
    assert bodies == [("application/json", b'{"a":1}')]


async def test_sends_a_file_upload_as_multipart_form_data() -> None:
    types: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        types.append(request.headers["content-type"])
        assert b"abc" in request.content
        return httpx.Response(200, json={})

    await send_json(call_with(handler, files={"file": ("a.txt", b"abc")}, data={"model": "m"}))
    assert types[0].startswith("multipart/form-data; boundary=")


async def test_maps_a_429_of_a_stream_to_rate_limit_with_the_retry_after_wait() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, headers={"retry-after": "2"}, text="slow down")

    with pytest.raises(LlmError) as caught:
        async with stream(call_with(handler, json_body={"stream": True})):
            pass
    assert (caught.value.kind, caught.value.context["retry_after_ms"]) == ("rate_limit", 2000)


async def test_gives_the_server_sent_events_of_a_stream() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="event: delta\ndata: {}\n\ndata: [DONE]\n\n")

    async with stream(call_with(handler, json_body={"stream": True})) as events:
        got = [(e.event, e.data) async for e in events]
    assert got == [("delta", "{}"), ("", "[DONE]")]


async def test_maps_a_transport_failure_to_network() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    with pytest.raises(LlmError) as caught:
        await send_json(call_with(handler, json_body={}))
    assert caught.value.kind == "network"

import json
from collections.abc import AsyncIterator, Callable, Iterator, Mapping
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import (
    LaunchwrightError,
    ProviderAnswer,
    ProviderCall,
    ProviderFetchInit,
    ProviderOptions,
    ProviderStreamSend,
    StreamAnswer,
    SyncStreamAnswer,
    client_send,
    client_send_sync,
    client_stream,
    client_stream_sync,
    provider_request,
    provider_request_async,
    provider_stream,
    provider_stream_sync,
    retry_after_ms,
    safe_url,
    status_suffix,
    urllib_send,
)

from ...support.loopback import Answer, loopback_servers

CASES_FILE = Path(__file__).parents[4] / "fixtures" / "shared-helpers.cases.json"
CASES: dict[str, Any] = json.loads(CASES_FILE.read_text(encoding="utf-8"))
URL_WITH_KEY = "https://api.example.com/v1/servers?api_key=k-123"
TOKEN = "Bearer t-secret"
OPTIONS = ProviderOptions(area="deploy.server", supplier="hetzner")
CALL = ProviderCall(url=URL_WITH_KEY, headers={"authorization": TOKEN})


@dataclass(frozen=True)
class Reply:
    status_code: int = 200
    text: str = ""
    headers: Mapping[str, str] = field(default_factory=dict)


@dataclass
class Stub:
    """A send function that answers each call with ``reply`` and keeps what it was sent."""

    reply: Reply
    sent: list[tuple[str, ProviderFetchInit]] = field(default_factory=list)

    def __call__(self, url: str, init: ProviderFetchInit) -> ProviderAnswer:
        self.sent.append((url, init))
        return self.reply


@dataclass
class Streamed:
    """A streamed answer whose body is read once, line by line or whole."""

    status_code: int
    body: str
    headers: Mapping[str, str] = field(default_factory=dict)
    closed: bool = False

    async def aread(self) -> bytes:
        return self.body.encode("utf-8")

    async def aiter_lines(self) -> AsyncIterator[str]:
        for line in self.body.splitlines():
            yield line


@dataclass
class SyncStreamed:
    """The blocking form of ``Streamed``."""

    status_code: int
    body: str
    headers: Mapping[str, str] = field(default_factory=dict)
    closed: bool = False

    def read(self) -> bytes:
        return self.body.encode("utf-8")

    def iter_lines(self) -> Iterator[str]:
        yield from self.body.splitlines()


@dataclass
class SyncClient:
    """The ``request`` and ``stream`` methods of ``httpx.Client``. It keeps each keyword set."""

    reply: Reply = field(default_factory=Reply)
    streamed: SyncStreamed = field(default_factory=lambda: SyncStreamed(200, ""))
    sent: list[dict[str, Any]] = field(default_factory=list)

    def request(self, method: str, url: str, **kwargs: Any) -> ProviderAnswer:
        self.sent.append({"method": method, "url": url, **kwargs})
        return self.reply

    @contextmanager
    def stream(self, method: str, url: str, **kwargs: Any) -> Iterator[SyncStreamAnswer]:
        self.sent.append({"method": method, "url": url, **kwargs})
        try:
            yield self.streamed
        finally:
            self.streamed.closed = True


@dataclass
class AsyncClient:
    """The ``request`` and ``stream`` methods of ``httpx.AsyncClient``. It keeps each keyword."""

    reply: Reply = field(default_factory=Reply)
    streamed: Streamed = field(default_factory=lambda: Streamed(200, ""))
    sent: list[dict[str, Any]] = field(default_factory=list)

    async def request(self, method: str, url: str, **kwargs: Any) -> ProviderAnswer:
        self.sent.append({"method": method, "url": url, **kwargs})
        return self.reply

    @asynccontextmanager
    async def stream(self, method: str, url: str, **kwargs: Any) -> AsyncIterator[StreamAnswer]:
        self.sent.append({"method": method, "url": url, **kwargs})
        yield self.streamed


def stream_of(answer: Streamed) -> ProviderStreamSend:
    @asynccontextmanager
    async def open_stream(url: str, init: ProviderFetchInit) -> AsyncIterator[StreamAnswer]:
        try:
            yield answer
        finally:
            answer.closed = True

    return open_stream


def failure(reply: Reply, options: ProviderOptions = OPTIONS) -> LaunchwrightError:
    with pytest.raises(LaunchwrightError) as caught:
        provider_request(Stub(reply), CALL, options)
    return caught.value


@pytest.fixture
def serve() -> Iterator[Callable[[Answer], str]]:
    with loopback_servers() as start:
        yield start


@pytest.mark.parametrize("case", CASES["statusSuffix"], ids=lambda c: str(c["status"]))
def test_status_suffix_maps_each_status_as_the_ts_kernel(case: dict[str, Any]) -> None:
    assert status_suffix(case["status"]) == case["suffix"]


@pytest.mark.parametrize("case", CASES["retryAfter"], ids=lambda c: repr(c["value"]))
def test_retry_after_ms_reads_seconds_and_dates_as_the_ts_kernel(case: dict[str, Any]) -> None:
    assert retry_after_ms(case["value"], case["nowMs"]) == case["ms"]


def test_safe_url_keeps_the_origin_and_the_path_only() -> None:
    assert safe_url("https://u:p@api.example.com:8443/v1/x?key=1#f") == (
        "https://api.example.com:8443/v1/x"
    )
    assert safe_url("not a url") == "(not a URL)"


def test_returns_the_status_and_the_parsed_json_body() -> None:
    out = provider_request(Stub(Reply(201, '{"id": 7}')), CALL, OPTIONS)
    assert (out.status, out.body) == (201, {"id": 7})


def test_sends_the_accept_header_and_a_json_body() -> None:
    stub = Stub(Reply())
    call = ProviderCall(url=URL_WITH_KEY, method="POST", json={"name": "a"})
    provider_request(stub, call, OPTIONS)
    init = stub.sent[0][1]
    assert (init.method, init.body) == ("POST", b'{"name":"a"}')
    assert init.headers == {"accept": "application/json", "content-type": "application/json"}


def test_returns_null_for_an_empty_body_and_text_when_asked() -> None:
    assert provider_request(Stub(Reply()), CALL, OPTIONS).body is None
    text = ProviderOptions(area="deploy.server", supplier="hetzner", expect="text")
    assert provider_request(Stub(Reply(text="<ok/>")), CALL, text).body == "<ok/>"


def test_maps_statuses_to_the_codes_of_the_caller_area() -> None:
    codes = [failure(Reply(status)).code for status in (302, 401, 402, 404, 409, 418, 503)]
    suffixes = ["redirect", "auth", "billing", "not-found", "refused", "http", "unavailable"]
    assert codes == [f"deploy.server.{s}" for s in suffixes]


def test_keeps_the_url_the_query_and_the_headers_out_of_the_error() -> None:
    error = failure(Reply(401))
    text = f"{error} {error.context}"
    for secret in ("k-123", "t-secret", "/v1/servers"):
        assert secret not in text


def test_puts_the_provider_message_of_a_refused_call_in_the_message() -> None:
    options = ProviderOptions(area="deploy.server", supplier="hetzner", what="create server")
    error = failure(Reply(422, '{"error": {"message": "name taken"}}'), options)
    assert error.code == "deploy.server.refused"
    assert str(error) == "hetzner: api.example.com answered 422 on create server: name taken"
    assert error.context["detail"] == "name taken"


def test_adds_retry_after_to_an_unavailable_answer() -> None:
    error = failure(Reply(429, headers={"Retry-After": "3"}))
    assert (error.code, error.context["retry_after_ms"]) == ("deploy.server.unavailable", 3000)


def test_returns_an_allowed_status_instead_of_raising() -> None:
    options = ProviderOptions(area="deploy.server", supplier="hetzner", allow=(404,))
    assert provider_request(Stub(Reply(404, '{"missing": true}')), CALL, options).status == 404


def test_fails_a_body_that_is_not_json_with_the_read_code() -> None:
    assert failure(Reply(200, "<html>")).code == "deploy.server.read"


def test_fails_a_send_that_raises_with_the_unavailable_code() -> None:
    def broken(url: str, init: ProviderFetchInit) -> ProviderAnswer:
        raise OSError("connection refused")

    with pytest.raises(LaunchwrightError) as caught:
        provider_request(broken, CALL, OPTIONS)
    assert caught.value.code == "deploy.server.unavailable"
    assert isinstance(caught.value.__cause__, OSError)


async def test_sends_through_an_async_send_function() -> None:
    async def send(url: str, init: ProviderFetchInit) -> ProviderAnswer:
        return Reply(200, '{"ok": true}')

    assert (await provider_request_async(send, CALL, OPTIONS)).body == {"ok": True}


def test_urllib_send_never_sends_the_bearer_header_to_a_redirect_target(
    serve: Callable[[Answer], str],
) -> None:
    reached: list[str | None] = []

    def target(h: BaseHTTPRequestHandler) -> None:
        reached.append(h.headers.get("Authorization"))
        h.send_response(200)
        h.end_headers()

    def origin(h: BaseHTTPRequestHandler) -> None:
        h.send_response(302)
        h.send_header("Location", f"{target_url}{h.path}")
        h.end_headers()

    target_url = serve(target)
    call = ProviderCall(url=f"{serve(origin)}/v2/", headers={"authorization": TOKEN})
    with pytest.raises(LaunchwrightError) as caught:
        provider_request(urllib_send, call, ProviderOptions(area="ci.registry", supplier="ghcr"))
    assert caught.value.code == "ci.registry.redirect"
    assert reached == []


async def test_gives_the_unread_stream_of_a_status_that_passes_and_closes_it() -> None:
    answer = Streamed(200, "data: 1\n\ndata: 2\n")
    async with provider_stream(stream_of(answer), CALL, OPTIONS) as res:
        assert [line async for line in res.aiter_lines()] == ["data: 1", "", "data: 2"]
        assert not answer.closed
    assert answer.closed


async def test_reads_and_raises_a_status_that_does_not_pass_on_a_stream() -> None:
    answer = Streamed(422, '{"error": {"message": "bad model"}}')
    with pytest.raises(LaunchwrightError) as caught:
        async with provider_stream(stream_of(answer), CALL, OPTIONS):
            pass
    assert caught.value.code == "deploy.server.refused"
    assert caught.value.context["detail"] == "bad model"
    assert answer.closed


async def test_raises_unavailable_with_the_cause_when_a_stream_does_not_open() -> None:
    @asynccontextmanager
    async def broken(url: str, init: ProviderFetchInit) -> AsyncIterator[StreamAnswer]:
        if url:
            raise OSError("connection refused")
        yield Streamed(200, "")

    with pytest.raises(LaunchwrightError) as caught:
        async with provider_stream(broken, CALL, OPTIONS):
            pass
    assert caught.value.code == "deploy.server.unavailable"
    assert isinstance(caught.value.__cause__, OSError)


def test_gives_the_answer_of_the_send_function_unread_when_raw_is_asked() -> None:
    reply = Reply(200, "binary")
    raw = ProviderOptions(area="deploy.server", supplier="hetzner", expect="raw")
    assert provider_request(Stub(reply), CALL, raw).body is reply


def test_client_send_sync_follows_no_redirect_and_keeps_the_client_timeout() -> None:
    client = SyncClient()
    provider_request(client_send_sync(client), CALL, OPTIONS)
    timed = ProviderOptions(area="deploy.server", supplier="hetzner", timeout_ms=2500)
    provider_request(client_send_sync(client), CALL, timed)
    assert client.sent[0]["follow_redirects"] is False
    assert "timeout" not in client.sent[0]
    assert client.sent[1]["timeout"] == 2.5


async def test_client_send_keeps_the_client_timeout_when_the_call_sets_none() -> None:
    client = AsyncClient()
    await provider_request_async(client_send(client), CALL, OPTIONS)
    timed = ProviderOptions(area="deploy.server", supplier="hetzner", timeout_ms=2500)
    await provider_request_async(client_send(client), CALL, timed)
    assert client.sent[0]["follow_redirects"] is False
    assert "timeout" not in client.sent[0]
    assert client.sent[1]["timeout"] == 2.5


async def test_client_stream_keeps_the_client_timeout_when_the_call_sets_none() -> None:
    client = AsyncClient()
    async with provider_stream(client_stream(client), CALL, OPTIONS):
        pass
    timed = ProviderOptions(area="deploy.server", supplier="hetzner", timeout_ms=2500)
    async with provider_stream(client_stream(client), CALL, timed):
        pass
    assert "timeout" not in client.sent[0]
    assert client.sent[1]["timeout"] == 2.5


def test_gives_the_unread_blocking_stream_of_a_status_that_passes_and_closes_it() -> None:
    client = SyncClient(streamed=SyncStreamed(200, "data: 1\n\ndata: 2\n"))
    with provider_stream_sync(client_stream_sync(client), CALL, OPTIONS) as res:
        assert list(res.iter_lines()) == ["data: 1", "", "data: 2"]
        assert not client.streamed.closed
    assert client.streamed.closed
    assert client.sent[0]["follow_redirects"] is False


def test_reads_and_raises_a_status_that_does_not_pass_on_a_blocking_stream() -> None:
    client = SyncClient(streamed=SyncStreamed(422, '{"error": {"message": "bad model"}}'))
    with (
        pytest.raises(LaunchwrightError) as caught,
        provider_stream_sync(client_stream_sync(client), CALL, OPTIONS),
    ):
        pass
    assert caught.value.code == "deploy.server.refused"
    assert caught.value.context["detail"] == "bad model"
    assert client.streamed.closed

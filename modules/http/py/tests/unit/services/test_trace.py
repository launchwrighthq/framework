import httpx
from fastapi import FastAPI
from launchwright.http import HttpProvider, create_app
from launchwright.kernel import current_trace, make_container

# The example header of the W3C trace context recommendation.
TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736"
HEADERS = {"traceparent": f"00-{TRACE_ID}-00f067aa0ba902b7-01", "x-request-id": "edge-42"}


def build(trace: dict[str, str] | None = None) -> FastAPI:
    http = {"trustedProxies": ["10.0.0.0/8"], "trace": trace or {}}
    app = create_app(make_container([HttpProvider()], {"http": http}))

    @app.get("/trace")
    async def trace() -> dict[str, str | None]:
        found = current_trace()
        assert found is not None
        return {"traceId": found.trace_id, "requestId": found.request_id}

    return app


def client(app: FastAPI, peer: str) -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app, client=(peer, 1234))
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


async def test_continues_the_trace_and_request_id_of_a_trusted_proxy() -> None:
    async with client(build(), "10.0.0.7") as c:
        res = await c.get("/trace", headers=HEADERS)
    assert res.json() == {"traceId": TRACE_ID, "requestId": "edge-42"}
    assert res.headers["x-request-id"] == "edge-42"


async def test_starts_a_new_trace_for_a_peer_that_is_not_a_proxy() -> None:
    async with client(build(), "203.0.113.9") as c:
        res = await c.get("/trace", headers=HEADERS)
    body = res.json()
    assert body["traceId"] != TRACE_ID
    assert body["requestId"] != "edge-42"
    assert res.headers["x-request-id"] == body["requestId"]


async def test_follows_accept_always_and_accept_never() -> None:
    async with client(build({"accept": "always"}), "203.0.113.9") as c:
        always = (await c.get("/trace", headers=HEADERS)).json()
    async with client(build({"accept": "never"}), "10.0.0.7") as c:
        never = (await c.get("/trace", headers=HEADERS)).json()
    assert always == {"traceId": TRACE_ID, "requestId": "edge-42"}
    assert never["traceId"] != TRACE_ID


async def test_sends_the_request_id_on_the_health_answer() -> None:
    async with client(build(), "10.0.0.7") as c:
        res = await c.get("/health", headers=HEADERS)
    assert res.headers["x-request-id"] == "edge-42"

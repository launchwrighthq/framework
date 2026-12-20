from collections.abc import AsyncIterator
from dataclasses import dataclass

import httpx
import pytest
from dishka import Provider as DishkaProvider
from dishka import Scope, provide
from dishka.integrations.fastapi import FromDishka, inject
from fastapi import Depends, FastAPI, Request
from launchwright.http import (
    RELEASE_HEADER,
    HttpError,
    HttpProvider,
    MemoryRateStore,
    RateStore,
    client_ip,
    create_app,
    parse_rate,
    rate_limit,
    request_container,
)
from launchwright.kernel import BootError, LaunchwrightError, make_container


@dataclass
class Visit:
    id: int
    path: str


class VisitProvider(DishkaProvider):
    """A REQUEST scoped value that reads the Request and records when its scope closes."""

    def __init__(self) -> None:
        super().__init__()
        self.opened = 0
        self.closed: list[int] = []

    @provide(scope=Scope.REQUEST)
    async def visit(self, request: Request) -> AsyncIterator[Visit]:
        self.opened += 1
        v = Visit(self.opened, request.url.path)
        yield v
        self.closed.append(v.id)


def build(
    settings: dict[str, object] | None = None, *, version: bool = False
) -> tuple[FastAPI, VisitProvider]:
    visits = VisitProvider()
    container = make_container([HttpProvider(), visits], settings or {})
    # The middleware reads HttpSettings from the container.
    app = create_app(container, version=version)

    @app.get("/visit/{name}")
    @inject
    async def visit(name: str, v: FromDishka[Visit], request: Request) -> dict[str, object]:
        same = await request_container(request).get(Visit)
        return {
            "id": v.id,
            "path": v.path,
            "same": same is v,
            "name": name,
            "ip": request.state.client_ip,
        }

    @app.get("/teapot")
    async def teapot() -> None:
        raise HttpError(418, "test.teapot", "I am a teapot", headers={"x-why": "tea"})

    return app, visits


def client(app: FastAPI, peer: str = "203.0.113.9") -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app, client=(peer, 1234))
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


async def test_opens_a_request_scope_per_request_and_closes_it_after_the_response() -> None:
    app, visits = build()
    async with client(app) as c:
        a = (await c.get("/visit/a")).json()
        b = (await c.get("/visit/b")).json()
    assert a == {"id": 1, "path": "/visit/a", "same": True, "name": "a", "ip": "203.0.113.9"}
    assert b["id"] == 2
    assert visits.closed == [1, 2]


async def test_answers_http_error_as_json() -> None:
    app, _ = build()
    async with client(app) as c:
        res = await c.get("/teapot")
    assert res.status_code == 418
    assert res.headers["x-why"] == "tea"
    assert res.json() == {"error": {"code": "test.teapot", "message": "I am a teapot"}}


async def test_reads_x_forwarded_for_only_through_trusted_proxies() -> None:
    app, _ = build({"http": {"trustedProxies": ["10.0.0.0/8"]}})
    async with client(app, peer="10.0.0.5") as c:
        res = await c.get("/visit/x", headers={"x-forwarded-for": "6.6.6.6, 1.2.3.4, 10.9.9.9"})
    assert res.json()["ip"] == "1.2.3.4"
    async with client(app, peer="203.0.113.1") as c:
        res = await c.get("/visit/x", headers={"x-forwarded-for": "1.2.3.4"})
    assert res.json()["ip"] == "203.0.113.1"
    assert client_ip("::ffff:203.0.113.2", None, []) == "203.0.113.2"


async def test_trusts_the_cloudflare_ranges_through_the_preset() -> None:
    app, _ = build({"http": {"trustedProxies": ["cloudflare"]}})
    async with client(app, peer="162.158.1.1") as c:
        res = await c.get("/visit/x", headers={"x-forwarded-for": "1.2.3.4"})
    assert res.json()["ip"] == "1.2.3.4"
    async with client(app, peer="198.51.100.7") as c:
        res = await c.get("/visit/x", headers={"x-forwarded-for": "1.2.3.4"})
    assert res.json()["ip"] == "198.51.100.7"


async def test_reads_the_client_address_header_from_its_peers_only() -> None:
    header = {"name": "cf-connecting-ip", "peers": ["cloudflare", "10.0.0.0/8"]}
    app, _ = build({"http": {"trustedProxies": ["10.0.0.0/8"], "clientIpHeader": header}})
    sent = {"cf-connecting-ip": "198.51.100.23", "x-forwarded-for": "1.2.3.4"}
    async with client(app, peer="10.0.0.5") as c:
        res = await c.get("/visit/x", headers=sent)
    assert res.json()["ip"] == "198.51.100.23"
    async with client(app, peer="203.0.113.1") as c:
        res = await c.get("/visit/x", headers=sent)
    assert res.json()["ip"] == "203.0.113.1"
    async with client(app, peer="10.0.0.5") as c:
        res = await c.get("/visit/x", headers={**sent, "cf-connecting-ip": "unknown"})
    assert res.json()["ip"] == "1.2.3.4"


def test_a_bad_proxy_range_fails_boot_with_the_key() -> None:
    with pytest.raises(BootError) as e:
        make_container([HttpProvider()], {"http": {"trustedProxies": ["proxy.internal"]}})
    assert "trusted" in str(e.value).lower()


async def test_provides_a_memory_rate_store() -> None:
    container = make_container([HttpProvider()], {})
    assert isinstance(await container.get(RateStore), MemoryRateStore)
    await container.close()


async def test_rate_limit_counts_per_client_in_a_fixed_window() -> None:
    now = [1_000_000_040_000]
    app, _ = build()

    @app.get("/r", dependencies=[Depends(rate_limit("2/min", now=lambda: now[0]))])
    async def limited() -> str:
        return "ok"

    async with client(app, peer="203.0.113.1") as c:
        first = await c.get("/r")
        assert first.headers["x-ratelimit-limit"] == "2"
        assert first.headers["x-ratelimit-remaining"] == "1"
        assert first.headers["x-ratelimit-reset"] == "1000000080"
        assert "ratelimit-limit" not in first.headers
        assert (await c.get("/r")).status_code == 200
        third = await c.get("/r")
        assert third.status_code == 429
        assert third.headers["retry-after"] == "40"
        assert third.json() == {
            "error": {"code": "http.rate.limited", "message": "Too many requests"}
        }
    async with client(app, peer="203.0.113.2") as c:
        assert (await c.get("/r")).status_code == 200
    now[0] += 40_000
    async with client(app, peer="203.0.113.1") as c:
        assert (await c.get("/r")).status_code == 200


def test_parse_rate_matches_the_ts_side() -> None:
    assert parse_rate("60/min") == parse_rate("60/m")
    assert (parse_rate("60/min").limit, parse_rate("60/min").window_ms) == (60, 60_000)
    assert parse_rate("100/15m").window_ms == 900_000
    assert parse_rate("1000/day").window_ms == 86_400_000
    for bad in ("60 per minute", "0/min", "5/fortnight"):
        with pytest.raises(LaunchwrightError) as e:
            parse_rate(bad)
        assert e.value.code == "http.rate.invalid"


async def test_memory_rate_store_drops_windows_after_their_end() -> None:
    store = MemoryRateStore()
    await store.hit("a", 1000, 0)
    await store.hit("b", 1000, 500)
    assert len(store) == 2
    await store.hit("c", 1000, 5000)
    assert len(store) == 1


STAMP = {
    "version": "1.4.0",
    "release": "1842-a1b2c3d",
    "commit": "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    "builtAt": "2026-11-20T10:31:07Z",
}


async def test_sets_the_release_header_on_a_success_and_a_refusal() -> None:
    app, _ = build({"stamp": STAMP})
    async with client(app) as c:
        ok = await c.get("/visit/a")
        refused = await c.get("/teapot")
        missing = await c.get("/missing")
    answers = [(r.status_code, r.headers.get_list(RELEASE_HEADER)) for r in (ok, refused, missing)]
    assert answers == [
        (200, [STAMP["release"]]),
        (418, [STAMP["release"]]),
        (404, [STAMP["release"]]),
    ]


async def test_answers_get_version_with_the_stamp_when_the_app_turns_it_on() -> None:
    app, _ = build({"stamp": STAMP}, version=True)
    async with client(app) as c:
        answer = await c.get("/version")
    assert (answer.status_code, answer.json()) == (200, STAMP)
    assert answer.headers.get("cache-control") == "no-store"


async def test_serves_no_version_route_by_default() -> None:
    app, _ = build({"stamp": STAMP})
    async with client(app) as c:
        answer = await c.get("/version")
    assert answer.status_code == 404

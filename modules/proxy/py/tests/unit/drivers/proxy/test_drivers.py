"""Real drivers on the recorded fixtures that the TS tests read too."""

import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from launchwright.proxy import (
    DataImpulseProxyProvider,
    IpRoyalProxyProvider,
    MobileProxyProvider,
    ProxyFault,
    WebshareProxyProvider,
    default_probe_fetch,
)
from launchwright.proxy.testing.recorded import override, recorded, recorded_probe
from pydantic import ValidationError

FIXTURES = Path(__file__).resolve().parents[5] / "fixtures"


def load(*parts: str) -> Any:
    return json.loads(FIXTURES.joinpath(*parts).read_text())


W = load("routes", "webshare.json")
M = load("routes", "mobile.json")
G = load("routes", "gateway.json")
PROBE = recorded_probe(G["probe"]["url"], G["probe"]["gatewayExit"])
PAGE1 = W["routes"][0]["url"]
NOW = datetime(2026, 11, 11, 10, tzinfo=UTC)


def webshare(**cfg: Any) -> tuple[WebshareProxyProvider, respx.Router]:
    client, router = recorded(W["routes"])
    return (
        WebshareProxyProvider({**W["config"], **cfg}, client=client, probe_fetch=PROBE),
        router,
    )


async def test_webshare_reads_every_page_and_keeps_valid_proxies() -> None:
    d, router = webshare()
    items = await d.inventory()
    assert [p.id for p in items] == ["d-1001", "d-1002", "d-1003", "d-1004"]
    first = items[0]
    assert (first.host, first.port, first.username, first.secret(), first.country) == (
        "198.51.100.11",
        6001,
        "wsuser1",
        "wspass-one",
        "US",
    )
    assert first.exit_ip == "198.51.100.11"
    assert router.calls[0].request.headers["authorization"] == f"Token {W['config']['apiKey']}"
    assert len(router.calls) == 2


@pytest.mark.parametrize(
    ("name", "scope", "code"),
    [
        ("unauthorized", "PROVIDER", "proxy.webshare.request"),
        ("throttled", "TRANSIENT", "proxy.webshare.request"),
        ("server", "TRANSIENT", "proxy.webshare.request"),
        ("malformed", "TRANSIENT", "proxy.webshare.invalid"),
    ],
)
async def test_webshare_maps_api_failures(name: str, scope: str, code: str) -> None:
    d, router = webshare()
    override(router, "GET", PAGE1, W["errors"][name])
    with pytest.raises(ProxyFault) as info:
        await d.inventory()
    assert (info.value.code, info.value.scope) == (code, scope)
    assert W["config"]["apiKey"] not in json.dumps([info.value.message, info.value.context])


async def test_webshare_refuses_a_next_link_off_the_endpoint() -> None:
    d, router = webshare()
    body = {**W["routes"][0]["body"], "next": "https://evil.example/api/v2/proxy/list/?page=2"}
    override(router, "GET", PAGE1, {"status": 200, "body": body})
    with pytest.raises(ProxyFault) as info:
        await d.inventory()
    assert info.value.code == "proxy.webshare.invalid"


async def test_webshare_replace_posts_the_addresses() -> None:
    d, router = webshare()
    first = (await d.inventory())[0]
    result = await d.replace([first], country="us")
    assert (result.id, result.state, result.removed, result.added) == (
        "98315",
        "validating",
        None,
        None,
    )
    request = router.calls.last.request
    assert request.url == "https://proxy.webshare.io/api/v3/proxy/replace/"
    assert json.loads(request.content) == {
        "to_replace": {"type": "ip_address", "ip_addresses": ["198.51.100.11"], "count": 1},
        "replace_with": [{"type": "country", "country_code": "US", "count": 1}],
        "dry_run": False,
    }


async def test_webshare_probe_with_another_exit_is_session() -> None:
    client, _ = recorded(W["routes"])

    async def other(url: str, proxy: Any, timeout: float) -> httpx.Response:
        return httpx.Response(200, json={"ip": "203.0.113.200"})

    d = WebshareProxyProvider(W["config"], client=client, probe_fetch=other)
    lease = await d.lease("session-1", True)
    result = await d.probe(lease.proxy)
    assert (result.ok, result.fault, result.exit_ip) == (False, "SESSION", "203.0.113.200")


async def test_default_probe_goes_through_httpx_and_maps_errors() -> None:
    """The default probe on respx: an answer, a 407 tunnel, a refused proxy, a timeout."""
    d = DataImpulseProxyProvider(G["dataimpulse"])
    proxy = (await d.lease("session-1", True)).proxy
    url = G["probe"]["url"]
    with respx.mock(assert_all_called=False) as router:
        route = router.get(url).mock(return_value=httpx.Response(200, json={"ip": "192.0.2.77"}))
        assert (await d.probe(proxy)).exit_ip == "192.0.2.77"
        assert (await default_probe_fetch(url, proxy, 1)).status_code == 200
        for error, scope in [
            (httpx.ProxyError("407 Proxy Authentication Required"), "PROVIDER"),
            (httpx.ConnectError("[Errno 111] Connection refused"), "PROVIDER"),
            (httpx.ConnectTimeout("timed out"), "TRANSIENT"),
        ]:
            route.mock(side_effect=error)
            result = await d.probe(proxy)
            assert (result.ok, result.fault) == (False, scope), error
            assert proxy.secret() not in (result.reason or "")


async def test_dataimpulse_sessions() -> None:
    d = DataImpulseProxyProvider(G["dataimpulse"], probe_fetch=PROBE, now=lambda: NOW)
    sticky = await d.lease("session-1", True, country="us")
    p = sticky.proxy
    assert (p.host, p.username, p.secret(), p.country) == (
        "gw.dataimpulse.com",
        "di_login__cr.us;sessttl.120",
        "di-secret-pass",
        "US",
    )
    assert 10000 <= p.port <= 20000
    assert p.id == f"dataimpulse:{p.port}"
    assert sticky.expires_at == NOW + timedelta(minutes=120, seconds=-10)
    rotating = await d.lease("session-1", False)
    assert (rotating.proxy.port, rotating.proxy.username, rotating.expires_at) == (
        823,
        "di_login",
        None,
    )


async def test_dataimpulse_ports_run_out() -> None:
    d = DataImpulseProxyProvider(
        {**G["dataimpulse"], "stickyPorts": {"from": 10000, "to": 10001}}, probe_fetch=PROBE
    )
    a = await d.lease("session-1", True)
    b = await d.lease("session-2", True)
    assert {a.proxy.port, b.proxy.port} == {10000, 10001}
    with pytest.raises(ProxyFault) as info:
        await d.lease("session-3", True)
    assert (info.value.code, info.value.scope) == ("proxy.dataimpulse.exhausted", "TRANSIENT")
    with pytest.raises(ValidationError):
        DataImpulseProxyProvider({**G["dataimpulse"], "login": "a__b"})


async def test_iproyal_sessions() -> None:
    d = IpRoyalProxyProvider(G["iproyal"], probe_fetch=PROBE)
    p = (await d.lease("session-1", True, country="DE")).proxy
    assert (p.host, p.port, p.username) == ("geo.iproyal.com", 12321, "iproyal_user")
    secret = p.secret() or ""
    assert re.fullmatch(r"ipr-secret-pass_country-de_session-[A-Za-z0-9]{8}_lifetime-120m", secret)
    rotating = (await d.lease("session-1", False, country="us")).proxy
    assert rotating.secret() == "ipr-secret-pass_country-us"
    with pytest.raises(ValidationError):
        IpRoyalProxyProvider({**G["iproyal"], "password": "x_session-abc"})


def mobile() -> tuple[MobileProxyProvider, respx.Router]:
    client, router = recorded(M["routes"])
    return MobileProxyProvider(M["config"], client=client), router


async def test_mobile_pick_rotate_status() -> None:
    d, router = mobile()
    lease = await d.lease("session-1", True)
    request = router.calls.last.request
    assert request.headers["authorization"] == f"Bearer {M['config']['token']}"
    assert dict(request.url.params) == {"identity": "session-1", "sticky": "1"}
    assert (await d.probe(lease.proxy)).ok
    rotated = await d.rotate(lease)
    assert json.loads(router.calls.last.request.content) == {"id": "mobile:modem-1"}
    assert rotated.proxy.exit_ip == "203.0.113.51"
    two = (await d.lease("session-2", True)).proxy
    assert (await d.probe(two)).fault == "TRANSIENT"
    override(
        router,
        "GET",
        "http://mobile-proxy.test:8080/status?id=mobile%3Amodem-1",
        M["errors"]["down"],
    )
    assert (await d.probe(lease.proxy)).fault == "PROVIDER"


async def test_mobile_failures() -> None:
    d, router = mobile()
    pick = "http://mobile-proxy.test:8080/pick?identity=session-1&sticky=1"
    override(router, "GET", pick, M["errors"]["unauthorized"])
    with pytest.raises(ProxyFault) as info:
        await d.lease("session-1", True)
    assert info.value.scope == "PROVIDER"
    override(router, "GET", pick, M["errors"]["none"])
    with pytest.raises(ProxyFault) as info:
        await d.lease("session-1", True)
    assert info.value.scope == "TRANSIENT"
    refused = respx.Router(assert_all_called=False)
    refused.route().mock(side_effect=httpx.ConnectError("[Errno 111] Connection refused"))
    down = MobileProxyProvider(
        M["config"], client=httpx.AsyncClient(transport=httpx.MockTransport(refused.async_handler))
    )
    with pytest.raises(ProxyFault) as info:
        await down.lease("session-1", True)
    assert (info.value.code, info.value.scope) == ("proxy.mobile.request", "PROVIDER")


async def test_names_the_profile_and_the_driver_on_each_endpoint_and_lease() -> None:
    client, _ = recorded(W["routes"])
    d = WebshareProxyProvider(W["config"], profile="webshare_dc", client=client, probe_fetch=PROBE)
    items = await d.inventory()
    lease = await d.lease("session-1", True)
    assert {(p.profile, p.driver) for p in items} == {("webshare_dc", "webshare")}
    assert (lease.profile, lease.proxy.profile, lease.proxy.driver) == (
        "webshare_dc",
        "webshare_dc",
        "webshare",
    )


def test_gives_a_gateway_profile_its_served_countries() -> None:
    limited = IpRoyalProxyProvider({**G["iproyal"], "countries": ["de", "fr"]}, profile="ipr")
    assert (limited.profile, limited.countries) == ("ipr", ("DE", "FR"))
    assert IpRoyalProxyProvider(G["iproyal"]).countries is None

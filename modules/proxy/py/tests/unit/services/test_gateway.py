"""The probe settings and the IPv4 dial address of the gateway drivers, on recorded answers."""

import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import httpx
import pytest
from launchwright.kernel import BootError
from launchwright.proxy import (
    DataImpulseProxyProvider,
    IpRoyalProxyProvider,
    Proxy,
    ProxyFault,
    ProxyProfiles,
    ProxySettings,
    WebshareProxyProvider,
)
from launchwright.proxy.testing.recorded import answer, recorded
from launchwright.testing import FakeClock

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
G: dict[str, Any] = json.loads((FIXTURES / "routes" / "gateway.json").read_text())
W: dict[str, Any] = json.loads((FIXTURES / "routes" / "webshare.json").read_text())
PROBE = G["probe"]


def profiles(raw: dict[str, dict[str, object]]) -> ProxyProfiles:
    return ProxyProfiles(ProxySettings.model_validate({"profiles": raw}).profiles, FakeClock().now)


def origins(asked: list[str]) -> Any:
    """A probe fetch that answers the ipify and the trace URL from the recorded answers."""
    by_url = {PROBE["url"]: PROBE["answer"], PROBE["trace"]: PROBE["traceAnswer"]}

    async def fetch(url: str, proxy: Proxy, timeout: float) -> httpx.Response:
        asked.append(url)
        return answer(by_url[url])

    return fetch


def resolver(answers: Sequence[str] | BaseException) -> Any:
    async def resolve(host: str) -> Sequence[str]:
        if isinstance(answers, BaseException):
            raise answers
        return answers

    return resolve


async def test_probes_each_probe_url_in_order_and_reads_the_trace_country() -> None:
    asked: list[str] = []
    urls = [PROBE["url"], PROBE["trace"]]
    d = IpRoyalProxyProvider({**G["iproyal"], "probeUrls": urls}, probe_fetch=origins(asked))
    result = await d.probe((await d.lease("session-1", True)).proxy)
    assert (result.ok, result.exit_ip, result.country) == (True, PROBE["gatewayExit"], "US")
    assert asked == urls


async def test_webshare_takes_probe_urls_too() -> None:
    asked: list[str] = []
    client, _ = recorded(W["routes"])
    urls = [PROBE["trace"]]
    cfg = {**W["config"], "probeUrls": urls}
    d = WebshareProxyProvider(cfg, client=client, probe_fetch=origins(asked))
    await d.probe((await d.lease("session-1", True)).proxy)
    assert asked == urls


def test_fails_boot_when_probe_url_and_probe_urls_are_both_set() -> None:
    raw = {"driver": "dataimpulse", **G["dataimpulse"], "probeUrl": PROBE["url"]}
    with pytest.raises(BootError) as caught:
        profiles({"di": {**raw, "probeUrls": [PROBE["trace"]]}}).check(".env")
    assert caught.value.key == "proxy.profiles.di.probeUrls"


def test_fails_boot_with_more_than_three_probe_urls() -> None:
    urls = [f"https://origin{i}.example/" for i in range(4)]
    with pytest.raises(BootError) as caught:
        profiles({"di": {"driver": "dataimpulse", **G["dataimpulse"], "probeUrls": urls}}).check()
    assert caught.value.key == "proxy.profiles.di.probeUrls"


async def test_maps_the_traffic_exhausted_answer_to_provider() -> None:
    async def refused(url: str, proxy: Proxy, timeout: float) -> httpx.Response:
        raise httpx.ProxyError(G["faults"]["trafficExhausted"])

    d = DataImpulseProxyProvider(G["dataimpulse"], probe_fetch=refused)
    result = await d.probe((await d.lease("session-1", True)).proxy)
    assert (result.ok, result.fault, result.reason, result.token) == (
        False,
        "PROVIDER",
        "fault token TRAFFIC_EXHAUSTED",
        "TRAFFIC_EXHAUSTED",
    )


async def test_reads_probe_ipv4_from_the_text_of_an_env_key() -> None:
    async def ipv6(url: str, proxy: Proxy, timeout: float) -> httpx.Response:
        return httpx.Response(200, json={"ip": "2001:db8::7"})

    d = IpRoyalProxyProvider({**G["iproyal"], "probeIpv4": "true"}, probe_fetch=ipv6)
    result = await d.probe((await d.lease("session-1", True)).proxy)
    assert (result.ok, result.fault, result.reason) == (
        False,
        "SESSION",
        "exit 2001:db8::7 is not IPv4",
    )


async def test_a_lease_with_dial_ipv4_holds_the_first_global_address() -> None:
    dial = G["dial"]
    d = DataImpulseProxyProvider(
        {**G["dataimpulse"], "dialIpv4": True}, resolve=resolver(dial["answers"])
    )
    lease = await d.lease("session-1", True)
    assert lease.proxy.host == dial["global"]
    assert lease.proxy.id.startswith("dataimpulse:")


async def test_a_lease_without_dial_ipv4_holds_the_gateway_host() -> None:
    d = DataImpulseProxyProvider(G["dataimpulse"], resolve=resolver(G["dial"]["answers"]))
    assert (await d.lease("session-1", True)).proxy.host == "gw.dataimpulse.com"


async def test_a_held_lease_keeps_its_dial_address() -> None:
    answers: list[str] = list(G["dial"]["answers"])

    async def resolve(host: str) -> Sequence[str]:
        return list(answers)

    d = IpRoyalProxyProvider({**G["iproyal"], "dialIpv4": "true"}, resolve=resolve)
    first = await d.lease("session-1", True)
    answers.reverse()
    answers.insert(0, "198.51.100.9")
    assert (await d.lease("session-1", True)).proxy.host == first.proxy.host
    assert (await d.lease("session-2", True)).proxy.host == "198.51.100.9"


@pytest.mark.parametrize(
    ("answers", "scope"),
    [
        (G["dial"]["nonGlobal"], "PROVIDER"),
        ([], "TRANSIENT"),
        (OSError(-2, "Name or service not known"), "TRANSIENT"),
    ],
)
async def test_a_dial_address_failure_raises_its_scope(
    answers: Sequence[str] | BaseException, scope: str
) -> None:
    d = IpRoyalProxyProvider({**G["iproyal"], "dialIpv4": True}, resolve=resolver(answers))
    with pytest.raises(ProxyFault) as info:
        await d.lease("session-1", False)
    assert (info.value.code, info.value.scope) == ("proxy.gateway.resolve", scope)


def test_fails_boot_for_dial_ipv4_with_the_https_scheme() -> None:
    raw = {"driver": "iproyal", **G["iproyal"], "dialIpv4": True, "scheme": "https"}
    with pytest.raises(BootError) as caught:
        profiles({"ipr": raw}).check(".env")
    assert caught.value.key == "proxy.profiles.ipr.scheme"

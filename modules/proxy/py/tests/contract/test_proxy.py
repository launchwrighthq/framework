import json
from pathlib import Path
from typing import Any

from launchwright.kernel.testing import contract_tests
from launchwright.proxy import (
    DataImpulseProxyProvider,
    IpRoyalProxyProvider,
    MobileProxyProvider,
    WebshareProxyProvider,
)
from launchwright.proxy.testing import PROXY_CONTRACT, FakeProxyProvider
from launchwright.proxy.testing.recorded import recorded, recorded_probe

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"


def load(*parts: str) -> Any:
    return json.loads(FIXTURES.joinpath(*parts).read_text())


CASES = load("contract", "proxy.cases.json")
WEBSHARE = load("routes", "webshare.json")
MOBILE = load("routes", "mobile.json")
GATEWAY = load("routes", "gateway.json")
PROBE = recorded_probe(GATEWAY["probe"]["url"], GATEWAY["probe"]["gatewayExit"])


def test_the_cases_are_those_of_cases_json_in_order() -> None:
    assert [c.name for c in PROXY_CONTRACT.cases] == [c["name"] for c in CASES["cases"]]


def make_webshare() -> WebshareProxyProvider:
    client, _ = recorded(WEBSHARE["routes"])
    return WebshareProxyProvider(WEBSHARE["config"], client=client, probe_fetch=PROBE)


def make_mobile() -> MobileProxyProvider:
    client, _ = recorded(MOBILE["routes"])
    return MobileProxyProvider(MOBILE["config"], client=client)


test_fake = contract_tests(PROXY_CONTRACT, FakeProxyProvider)
test_webshare = contract_tests(PROXY_CONTRACT, make_webshare)
test_dataimpulse = contract_tests(
    PROXY_CONTRACT, lambda: DataImpulseProxyProvider(GATEWAY["dataimpulse"], probe_fetch=PROBE)
)
test_iproyal = contract_tests(
    PROXY_CONTRACT, lambda: IpRoyalProxyProvider(GATEWAY["iproyal"], probe_fetch=PROBE)
)
test_mobile = contract_tests(PROXY_CONTRACT, make_mobile)

"""The probe answer: the exit country that it names, and the part of it that the probe reads."""

from collections.abc import AsyncIterator

import httpx
import respx
from launchwright.proxy import Proxy
from launchwright.proxy.services.probe import (
    PROBE_BODY_MAX_BYTES,
    Observation,
    classify_probe,
    default_probe_fetch,
    observe_response,
)

PROXY = Proxy(id="p1", profile="x", driver="fake", scheme="http", host="198.51.100.1", port=8080)


def test_reads_the_exit_country_of_the_probe_answer() -> None:
    for body in ({"ip": "192.0.2.1", "country": "de"}, {"ip": "192.0.2.1", "countryCode": "DE"}):
        obs = observe_response(httpx.Response(200, json=body))
        assert (obs.ip, obs.country) == ("192.0.2.1", "DE")
    assert observe_response(httpx.Response(200, json={"ip": "192.0.2.1"})).country is None


def test_gives_the_exit_country_with_a_passing_probe() -> None:
    result = classify_probe(Observation("exit", ip="192.0.2.1", country="FR"), "PROVIDER")
    assert (result.ok, result.exit_ip, result.country) == (True, "192.0.2.1", "FR")


async def test_default_fetch_stops_reading_the_body_at_its_cap() -> None:
    pulled: list[int] = []

    async def endless() -> AsyncIterator[bytes]:
        # 1 MiB in chunks of 1 KiB. The probe needs the first 4 KiB only.
        for i in range(1024):
            pulled.append(i)
            yield b"x" * 1024

    with respx.mock(assert_all_called=True) as router:
        router.get("https://origin.example/").mock(
            return_value=httpx.Response(200, content=endless())
        )
        response = await default_probe_fetch("https://origin.example/", PROXY, 1)
    assert len(response.content) == PROBE_BODY_MAX_BYTES
    assert len(pulled) <= PROBE_BODY_MAX_BYTES // 1024 + 1

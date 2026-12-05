"""The exit country that a probe answer names."""

import httpx
from launchwright.proxy.services.probe import Observation, classify_probe, observe_response


def test_reads_the_exit_country_of_the_probe_answer() -> None:
    for body in ({"ip": "192.0.2.1", "country": "de"}, {"ip": "192.0.2.1", "countryCode": "DE"}):
        obs = observe_response(httpx.Response(200, json=body))
        assert (obs.ip, obs.country) == ("192.0.2.1", "DE")
    assert observe_response(httpx.Response(200, json={"ip": "192.0.2.1"})).country is None


def test_gives_the_exit_country_with_a_passing_probe() -> None:
    result = classify_probe(Observation("exit", ip="192.0.2.1", country="FR"), "PROVIDER")
    assert (result.ok, result.exit_ip, result.country) == (True, "192.0.2.1", "FR")

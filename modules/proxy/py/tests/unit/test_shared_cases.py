"""The shared cases of ``fixtures/cases/shared.json``; the TS side runs the same table."""

import json
import logging
from pathlib import Path
from typing import Any

import httpx
import pytest
from launchwright.cache import FakeCacheDriver, GuardedCacheDriver
from launchwright.proxy import (
    NON_GLOBAL_IPV4,
    CacheBreakerStore,
    CircuitBreaker,
    Observation,
    ProbeFetch,
    Proxy,
    classify_probe,
    pick_dial_ipv4,
    probe_through,
    redact_url,
    scrub,
)
from launchwright.proxy.testing.recorded import answer
from pydantic import SecretStr

CASES: dict[str, Any] = json.loads(
    (Path(__file__).resolve().parents[3] / "fixtures" / "cases" / "shared.json").read_text()
)


def _proxy(fields: dict[str, Any]) -> Proxy:
    f = dict(fields)
    password = f.pop("password", None)
    exit_ip = f.pop("exitIp", None)
    return Proxy(
        **f,
        password=SecretStr(password) if password is not None else None,
        exit_ip=exit_ip,
    )


@pytest.mark.parametrize("case", CASES["endpoints"], ids=lambda c: c["fields"]["id"])
def test_endpoint_urls(case: dict[str, Any]) -> None:
    p = _proxy(case["fields"])
    assert p.url() == case["url"]
    assert p.redacted_url() == case["redacted"]
    password = case["fields"].get("password")
    if password is not None:
        assert password not in repr(p)
        assert password not in str(p)


@pytest.mark.parametrize("case", CASES["redact"], ids=lambda c: c["in"])
def test_redact_url(case: dict[str, str]) -> None:
    assert redact_url(case["in"]) == case["out"]


@pytest.mark.parametrize("case", CASES["scrub"], ids=lambda c: c["in"])
def test_scrub(case: dict[str, Any]) -> None:
    assert scrub(case["in"], case["secrets"]) == case["out"]


@pytest.mark.parametrize("case", CASES["classify"], ids=lambda c: c["name"])
def test_classify(case: dict[str, Any]) -> None:
    result = classify_probe(
        Observation.of(case["observation"]), case["refused"], case.get("expectedExit")
    )
    expect = case["expect"]
    assert (result.ok, result.fault, result.exit_ip, result.token, result.status) == (
        expect["ok"],
        expect.get("fault"),
        expect.get("exitIp"),
        expect.get("token"),
        expect.get("status"),
    )


def _answering(answers: list[dict[str, Any]]) -> tuple[ProbeFetch, list[str]]:
    """A probe fetch that gives the answers in order, and the URLs it got."""
    asked: list[str] = []

    async def fetch(url: str, proxy: Proxy, timeout: float) -> httpx.Response:
        a = answers[len(asked)]
        asked.append(url)
        if "error" in a:
            raise httpx.ProxyError(a["error"])
        return answer(a)

    return fetch, asked


@pytest.mark.parametrize("case", CASES["probe"], ids=lambda c: c["name"])
async def test_probe(case: dict[str, Any]) -> None:
    fetch, asked = _answering(case["answers"])
    result = await probe_through(
        _proxy(CASES["endpoints"][0]["fields"]),
        fetch=fetch,
        url=[f"https://origin{i}.example/" for i in range(len(case["answers"]))],
        timeout_ms=1000,
        refused="SESSION",
        expected_exit=case.get("expectedExit"),
        ipv4=case.get("ipv4", False),
        tokens=case.get("tokens"),
    )
    expect = case["expect"]
    seen = (
        result.ok,
        result.fault,
        result.exit_ip,
        result.reason,
        result.country,
        result.token,
        result.status,
    )
    assert seen == (
        expect["ok"],
        expect.get("fault"),
        expect.get("exitIp"),
        expect.get("reason"),
        expect.get("country"),
        expect.get("token"),
        expect.get("status"),
    )
    assert len(asked) == case.get("calls", len(case["answers"]))


def test_skips_the_non_global_ranges_of_the_shared_cases() -> None:
    assert list(NON_GLOBAL_IPV4) == CASES["dialIpv4"]["nonGlobal"]


@pytest.mark.parametrize("case", CASES["dialIpv4"]["picks"], ids=lambda c: c["name"])
def test_dial_pick(case: dict[str, Any]) -> None:
    assert pick_dial_ipv4(case["answers"]) == case["expect"]


async def test_cache_outage_reads_as_closed() -> None:
    cache = FakeCacheDriver()
    guarded = GuardedCacheDriver(cache, logging.getLogger("test.proxy"))
    breaker = CircuitBreaker(1000, lambda: 0.0, CacheBreakerStore(guarded))
    await breaker.report("a", "PROVIDER")
    assert await breaker.state("a") == "open"
    cache.down = True
    assert await breaker.acquire("a") == "pass"

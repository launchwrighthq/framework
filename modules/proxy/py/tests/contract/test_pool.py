"""The service-free rules of ``fixtures/contract/pool.cases.json``. The TS contract suite runs the
same cases, and the allocator integration tests of both languages run the ``assign`` cases."""

from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

import pytest
from launchwright.cache import MemoryCacheDriver
from launchwright.kernel import LaunchwrightError
from launchwright.proxy import (
    BreakerStore,
    CacheBreakerStore,
    Candidate,
    CircuitBreaker,
    Lease,
    LeaseBook,
    MemoryBreakerStore,
    ProxyFault,
    closeness,
    nearest_country,
    pick_proxy,
    rank_candidates,
)
from launchwright.proxy.services.geo import Centroid
from launchwright.proxy.services.leases import check_lease_options

from ..support.pool_cases import CONTRACT_RULES, INTEGRATION_RULES, POOL_CASES, cases_of, endpoint

NOW = datetime.fromisoformat(POOL_CASES["now"])


def _name(c: dict[str, Any]) -> str:
    return str(c["name"])


def _outcome(run: Callable[[], dict[str, Any]]) -> dict[str, Any]:
    """The answer of ``run``, or the code (and scope) of the LaunchwrightError that it raises."""
    try:
        return run()
    except ProxyFault as e:
        return {"error": e.code, "scope": e.scope}
    except LaunchwrightError as e:
        return {"error": e.code}


def _candidate(c: dict[str, Any]) -> Candidate:
    if "exit" not in c:
        serves = c["serves"]
        served = tuple(serves) if serves is not None else None
        return Candidate(None, c["profile"], None, None, 0, None, serves=served)
    seen = datetime.fromisoformat(c.get("lastSeenAt", POOL_CASES["now"]))
    return Candidate(c["exit"], c["profile"], c["country"], c["ip"], c["load"], seen)


def test_gives_each_case_a_rule_that_one_tier_runs() -> None:
    known = (*CONTRACT_RULES, *INTEGRATION_RULES)
    assert [c["name"] for c in POOL_CASES["cases"] if c["input"]["rule"] not in known] == []


@pytest.mark.parametrize("case", cases_of("closeness"), ids=_name)
def test_ranks_the_closeness_of_two_addresses(case: dict[str, Any]) -> None:
    assert closeness(case["input"]["previous"], case["input"]["ip"]) == case["expect"]


@pytest.mark.parametrize("case", cases_of("nearest"), ids=_name)
def test_gives_the_nearest_served_country(case: dict[str, Any]) -> None:
    inp = case["input"]
    table = (
        {k: Centroid(v["lat"], v["lon"]) for k, v in inp["centroids"].items()}
        if "centroids" in inp
        else None
    )
    result = nearest_country(inp["target"], inp["served"], table)
    assert {"country": result.country, "unknown": list(result.unknown)} == case["expect"]


@pytest.mark.parametrize("case", cases_of("rank"), ids=_name)
def test_ranks_the_candidates_of_a_request(case: dict[str, Any]) -> None:
    inp = case["input"]
    ranking = rank_candidates(
        [_candidate(c) for c in inp["candidates"]],
        inp["chain"],
        target=inp["target"],
        strict_country=inp["strictCountry"],
        previous_ip=inp.get("previousIp"),
    )
    ranked = [c.exit_id or f"{c.profile} session" for c in ranking.ranked]
    assert {"country": ranking.country, "ranked": ranked} == case["expect"]


@pytest.mark.parametrize("case", cases_of("leaseOptions"), ids=_name)
def test_checks_the_options_of_a_lease(case: dict[str, Any]) -> None:
    inp = case["input"]
    identity = inp["identity"] * inp.get("repeat", 1)
    got = _outcome(lambda: {"country": check_lease_options(identity, inp.get("country"))})
    assert got == case["expect"]


@pytest.mark.parametrize("case", cases_of("pick"), ids=_name)
def test_picks_a_proxy_of_an_inventory(case: dict[str, Any]) -> None:
    inp = case["input"]

    def run() -> dict[str, Any]:
        picked = pick_proxy(
            inp["driver"],
            [endpoint(p) for p in inp["inventory"]],
            inp["identity"],
            inp["sticky"],
            country=inp.get("country"),
            exclude=inp.get("exclude", ()),
            taken=inp.get("taken", ()),
        )
        return {"proxy": picked.id}

    assert _outcome(run) == case["expect"]


@pytest.mark.parametrize("case", cases_of("leaseBook"), ids=_name)
def test_keeps_the_sticky_leases_of_a_driver(case: dict[str, Any]) -> None:
    now = [NOW]
    book = LeaseBook(lambda: now[0])

    def lease(spec: dict[str, Any]) -> Lease:
        ttl = spec.get("ttlMs")
        return Lease(
            id=spec["id"],
            profile="fake",
            identity=spec["identity"],
            sticky=spec["sticky"],
            proxy=endpoint(spec["proxy"]),
            created_at=now[0],
            expires_at=now[0] + timedelta(milliseconds=ttl) if ttl is not None else None,
        )

    seen: list[dict[str, Any]] = []
    for i, step in enumerate(case["input"]["steps"]):
        now[0] = NOW + timedelta(milliseconds=step["at"])
        if step["op"] == "hold":
            book.hold(lease(step["lease"]))
        elif step["op"] == "drop":
            book.drop(lease(step["lease"]))
        elif step["op"] == "held":
            held = book.held(
                step["identity"], country=step.get("country"), exclude=step.get("exclude", ())
            )
            seen.append({"step": i, "result": held.id if held is not None else None})
        else:
            seen.append({"step": i, "result": sorted(book.taken_by(step.get("identity")))})
    assert seen == case["expect"]


def _stores(kind: str, now: Callable[[], float]) -> tuple[BreakerStore, BreakerStore]:
    """memory: one breaker in this process. cache: two breakers (two processes) on one cache."""
    if kind == "memory":
        store = MemoryBreakerStore()
        return store, store
    cache = MemoryCacheDriver(now=now)
    return CacheBreakerStore(cache), CacheBreakerStore(cache)


@pytest.mark.parametrize("kind", ["memory", "cache"])
@pytest.mark.parametrize("case", cases_of("breaker"), ids=_name)
async def test_opens_and_closes_the_breaker_of_a_profile(case: dict[str, Any], kind: str) -> None:
    now = [0.0]

    def clock() -> float:
        return now[0]

    # Each step goes to the next breaker in turn, so a step sees only the stored state.
    breakers = [CircuitBreaker(case["input"]["cooldownMs"], clock, s) for s in _stores(kind, clock)]
    seen: list[dict[str, Any]] = []
    for i, step in enumerate(case["input"]["steps"]):
        now[0] = step["at"]
        breaker = breakers[i % 2]
        if step["op"] == "acquire":
            seen.append({"step": i, "result": await breaker.acquire(step["provider"])})
        elif step["op"] == "state":
            seen.append({"step": i, "result": await breaker.state(step["provider"])})
        else:
            await breaker.report(step["provider"], step["outcome"])
    assert seen == case["expect"]

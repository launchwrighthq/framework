"""The contract suite of the rate store kind. Case names: ``fixtures/contract/store.cases.json``.

A project runs it on its own store: ``test_mine = contract_tests(RATE_STORE_CONTRACT, MyStore)``.
"""

import asyncio
import uuid
from dataclasses import replace

from launchwright.kernel import module_fixture
from launchwright.kernel.testing import ContractCase, define_contract
from launchwright.ratelimit.drivers.store.contract import (
    FIXED_WINDOW,
    RATE_STORE_SPEC_VERSION,
    SLIDING_WINDOW,
    TOKEN_BUCKET,
    RateStoreDriver,
)
from launchwright.ratelimit.services.algorithm import BucketState, Outcome, Step, outcome

CASES = module_fixture("launchwright.ratelimit", "contract")

T0 = 1_800_000_000_000
"""A time at the start of a window of 1 s, 10 s and 60 s."""


def fixed(limit: int, window_ms: int = 1_000) -> Step:
    return Step("fixed-window", limit, window_ms, limit)


def sliding(limit: int, window_ms: int = 1_000) -> Step:
    return Step("sliding-window", limit, window_ms, limit)


def bucket(limit: int, capacity: int, window_ms: int = 1_000) -> Step:
    return Step("token-bucket", limit, window_ms, capacity)


def fresh() -> str:
    return f"rl:contract:{uuid.uuid4()}"


async def _takes(d: RateStoreDriver, key: str, s: Step, now: int, n: int) -> list[bool]:
    return [(await d.take(key, s, now)).ok for _ in range(n)]


async def fixed_window(d: RateStoreDriver) -> None:
    key, s = fresh(), fixed(3)
    assert await _takes(d, key, s, T0 + 100, 4) == [True, True, True, False]
    refused = await d.take(key, s, T0 + 400)
    assert not refused.ok and refused.state.count == 3
    assert outcome(s, refused, T0 + 400) == Outcome(0, T0 + 1_000, 600)
    nxt = await d.take(key, s, T0 + 1_000)
    assert nxt.ok and outcome(s, nxt, T0 + 1_000) == Outcome(2, T0 + 2_000, 0)


async def sliding_window(d: RateStoreDriver) -> None:
    key, s = fresh(), sliding(4)
    assert await _takes(d, key, s, T0 + 100, 5) == [True, True, True, True, False]
    assert await _takes(d, key, s, T0 + 1_500, 3) == [True, True, False]
    refused = await d.take(key, s, T0 + 1_500)
    assert refused.state == BucketState(2, 4, T0 + 1_000)
    assert outcome(s, refused, T0 + 1_500).retry_after_ms == 250
    assert await _takes(d, key, s, T0 + 3_000, 4) == [True, True, True, True]


async def token_bucket(d: RateStoreDriver) -> None:
    if not d.supports(TOKEN_BUCKET):
        return
    key, s = fresh(), bucket(10, 3)
    assert await _takes(d, key, s, T0, 4) == [True, True, True, False]
    refused = await d.take(key, s, T0 + 50)
    assert not refused.ok and outcome(s, refused, T0 + 50).retry_after_ms == 50
    assert (await d.take(key, s, T0 + 100)).ok
    assert not (await d.take(key, s, T0 + 100)).ok
    assert await _takes(d, key, s, T0 + 60_000, 4) == [True, True, True, False]


async def independent_keys(d: RateStoreDriver) -> None:
    a, b, s = fresh(), fresh(), fixed(1)
    assert (await d.take(a, s, T0)).ok
    assert not (await d.take(a, s, T0)).ok
    assert (await d.take(b, s, T0)).ok


def runs_fixed_and_sliding(d: RateStoreDriver) -> None:
    assert d.supports(FIXED_WINDOW)
    assert d.supports(SLIDING_WINDOW)


async def cost_of_two(d: RateStoreDriver) -> None:
    key, s = fresh(), replace(fixed(3), cost=2)
    assert (await d.take(key, s, T0)).ok
    assert not (await d.take(key, s, T0)).ok
    assert (await d.take(key, fixed(3), T0)).ok


async def peek_reads(d: RateStoreDriver) -> None:
    key, s = fresh(), fixed(2)
    assert await d.peek(key, s, T0) is None
    await d.take(key, s, T0)
    seen = await d.peek(key, s, T0 + 10)
    assert seen is not None
    assert seen.count == 1
    assert await d.peek(key, s, T0 + 20) == seen
    assert (await d.take(key, s, T0 + 30)).ok


async def reset_removes(d: RateStoreDriver) -> None:
    key, s = fresh(), fixed(1)
    await d.take(key, s, T0)
    await d.reset(key)
    assert (await d.take(key, s, T0)).ok


async def lists_buckets(d: RateStoreDriver) -> None:
    """A store with the capability ``list`` gives the live buckets of a prefix, in key order."""
    if not d.supports("list"):
        return
    lister = getattr(d, "list")  # noqa: B009 - list is optional and not part of the protocol
    prefix, s = f"{fresh()}:", fixed(5)
    await d.take(f"{prefix}a", s, T0)
    await d.take(f"{prefix}b", s, T0)
    await d.take(f"{prefix}b", s, T0)
    await d.take(f"{fresh()}:c", s, T0)
    listed = await lister(prefix, 10, T0 + 10)
    assert [(b.key, b.state.count) for b in listed] == [(f"{prefix}a", 1), (f"{prefix}b", 2)]
    assert len(await lister(prefix, 1, T0 + 10)) == 1


async def parallel_takes(d: RateStoreDriver) -> None:
    steps = [fixed(5, 60_000), sliding(5, 60_000)]
    if d.supports(TOKEN_BUCKET):
        steps.append(bucket(5, 5, 60_000))
    for s in steps:
        key = fresh()
        results = await asyncio.gather(*(d.take(key, s, T0 + 7) for _ in range(25)))
        assert sum(1 for r in results if r.ok) == 5


RATE_STORE_CONTRACT = define_contract(
    "ratelimit.store",
    RATE_STORE_SPEC_VERSION,
    [
        ContractCase("runs the fixed and the sliding window", runs_fixed_and_sliding),
        ContractCase(
            "fixed window: the limit passes, the next take is refused, a new window starts at 0",
            fixed_window,
        ),
        ContractCase("fixed window: a cost of 2 takes two units", cost_of_two),
        ContractCase("sliding window: the previous window counts with its weight", sliding_window),
        ContractCase(
            "token bucket: the burst passes at once, then one token per refill step", token_bucket
        ),
        ContractCase("keys are independent", independent_keys),
        ContractCase("peek reads the state without a take", peek_reads),
        ContractCase("reset removes the bucket (or the store refuses it)", reset_removes),
        ContractCase("list gives the live buckets of a prefix", lists_buckets),
        ContractCase("N parallel takes never pass more than the limit", parallel_takes),
    ],
    cases_file=CASES / "store.cases.json",
)

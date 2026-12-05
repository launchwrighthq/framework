"""The effect ledger through the async worker on the fake driver."""

from __future__ import annotations

import asyncio
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    Effect,
    EffectOptions,
    FakeQueueDriver,
    JobContext,
    QuotaItem,
    WaitFor,
    Worker,
    WorkerOptions,
    job,
    settled_event,
)
from launchwright.queue.services.effects import EFFECT_STATES, POLICIES, Policy
from launchwright.queue.services.ledger import decide
from launchwright.testing import FakeClock

from ...support.effect_moves import CONTRACT


class Unclear(Exception):
    """A call that timed out: nobody knows whether the provider acted."""


class Refused(Exception):
    status_code = 422


@dataclass
class Provider:
    """An external API that counts its calls and the keys it got."""

    keys: list[str] = field(default_factory=list)
    fail: list[BaseException] = field(default_factory=list)

    def send(self, key: str) -> dict[str, str]:
        self.keys.append(key)
        if self.fail:
            raise self.fail.pop(0)
        return {"report_id": f"r-{len(self.keys)}"}


@dataclass(frozen=True)
class Held:
    """The ``QuotaHeld`` answer of ``ratelimit``."""

    id: str
    refused: bool = False


@dataclass(frozen=True)
class Full:
    """The ``QuotaRefused`` answer of ``ratelimit``."""

    retry_after_ms: int
    policy: str
    refused: bool = True


@dataclass
class Quota:
    """An ``EffectQuota`` in the shape of ``ratelimit.quota_holder``: async, mappings in."""

    refuse: bool = False
    owners: list[str] = field(default_factory=list)
    items: list[list[Mapping[str, Any]]] = field(default_factory=list)
    committed: list[str] = field(default_factory=list)
    released: list[str] = field(default_factory=list)

    async def reserve(self, items: Sequence[Mapping[str, Any]], owner: str) -> Held | Full:
        if self.refuse:
            return Full(retry_after_ms=60_000, policy="exports.daily")
        self.owners.append(owner)
        self.items.append(list(items))
        return Held(f"hold-{len(self.owners)}")

    async def commit(self, id: str) -> None:
        self.committed.append(id)

    async def release(self, id: str) -> None:
        self.released.append(id)


def setup(clock: FakeClock, provider: Provider, **options: Any) -> tuple[FakeQueueDriver, Worker]:
    driver = FakeQueueDriver(clock)
    runs: list[int] = []

    @job("report.send", max_attempts=5)
    async def publish(p: dict[str, Any], ctx: JobContext) -> dict[str, Any]:
        runs.append(ctx.attempts)
        sent = await ctx.effect("report.push", p["report"], provider.send, **options)
        if p.get("crash_once") and len(runs) == 1:
            raise RuntimeError("crash after the send")
        return {"report": sent}

    return driver, Worker(driver, [publish], WorkerOptions(clock=clock))


async def test_runs_a_confirmed_effect_once_when_the_handler_fails_after_it(
    clock: FakeClock,
) -> None:
    provider = Provider()
    driver, worker = setup(clock, provider)
    payload = {"report": "a", "crash_once": True}
    job_id = await driver.enqueue("report.send", payload, tenant_id=None)
    await worker.run_once()
    assert driver.jobs[job_id].state == "failed"
    await clock.advance(3_600)
    await worker.run_once()
    [effect] = driver.effects.rows.values()
    assert (effect.state, effect.calls, provider.keys) == ("confirmed", 1, ["a"])
    assert driver.jobs[job_id].state == "succeeded"
    assert driver.jobs[job_id].result == {"report": {"report_id": "r-1"}}


async def test_moves_an_unclear_call_to_uncertain_and_the_job_to_waiting(
    clock: FakeClock,
) -> None:
    provider = Provider(fail=[Unclear("read timeout")])
    driver, worker = setup(clock, provider)
    job_id = await driver.enqueue("report.send", {"report": "b"}, tenant_id=None)
    await worker.run_once()
    [effect] = driver.effects.rows.values()
    stored = driver.jobs[job_id]
    assert (effect.state, effect.calls) == ("uncertain", 1)
    assert (stored.state, stored.lease_owner) == ("waiting", settled_event(effect.id))
    assert await worker.run_once() == 0
    assert provider.keys == ["b"]


async def test_fails_a_refused_call_and_calls_again_on_the_retry(clock: FakeClock) -> None:
    provider = Provider(fail=[Refused("bad title")])
    driver, worker = setup(clock, provider)
    job_id = await driver.enqueue("report.send", {"report": "c"}, tenant_id=None)
    await worker.run_once()
    [effect] = driver.effects.rows.values()
    assert (effect.state, driver.jobs[job_id].state) == ("failed", "failed")
    await clock.advance(3_600)
    await worker.run_once()
    [effect] = driver.effects.rows.values()
    assert (effect.state, effect.calls, provider.keys) == ("confirmed", 2, ["c", "c"])


async def test_calls_an_idempotent_effect_again_with_the_same_key(clock: FakeClock) -> None:
    provider = Provider(fail=[Unclear("reset")])
    driver, worker = setup(clock, provider, policy="idempotent")
    job_id = await driver.enqueue("report.send", {"report": "d"}, tenant_id=None)
    await worker.run_once()
    assert driver.jobs[job_id].state == "failed"
    await clock.advance(3_600)
    await worker.run_once()
    assert provider.keys == ["d", "d"]
    assert driver.jobs[job_id].state == "succeeded"


async def test_keeps_the_hold_of_an_idempotent_row_when_the_job_calls_again(
    clock: FakeClock,
) -> None:
    quota = Quota()
    provider = Provider(fail=[Unclear("reset")])
    driver = FakeQueueDriver(clock)
    items = [QuotaItem("exports.daily", "tenant-1")]

    @job("report.again")
    async def send(p: dict[str, Any], ctx: JobContext) -> Any:
        return await ctx.effect("report.push", "i", provider.send, policy="idempotent", quota=items)

    job_id = await driver.enqueue("report.again", {}, tenant_id=None)
    worker = Worker(driver, [send], WorkerOptions(clock=clock, quota=quota))
    await worker.run_once()
    await clock.advance(3_600)
    await worker.run_once()
    [effect] = driver.effects.rows.values()
    assert (driver.jobs[job_id].state, effect.payload["quota_hold"]) == ("succeeded", "hold-1")
    assert (quota.owners, quota.committed, quota.released) == ([effect.id], ["hold-1"], [])


async def test_stops_a_worker_whose_lease_ended_before_the_call(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    provider = Provider()
    seen: list[str] = []

    @job("report.late")
    async def late(p: dict[str, Any], ctx: JobContext) -> None:
        await clock.advance(31)
        try:
            await ctx.effect("report.push", "e", provider.send)
        except LaunchwrightError as error:
            seen.append(error.code)
            raise

    await driver.enqueue("report.late", {}, tenant_id=None)
    await Worker(driver, [late], WorkerOptions(clock=clock, heartbeat_ms=3_600_000)).run_once()
    assert (seen, provider.keys, driver.effects.rows) == (["queue.lease.lost"], [], {})


async def test_makes_one_call_for_two_jobs_with_one_effect_key(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    provider = Provider()
    entered, go = asyncio.Event(), asyncio.Event()

    async def slow_post(key: str) -> dict[str, str]:
        entered.set()
        await go.wait()
        return provider.send(key)

    @job("report.twice")
    async def twice(p: dict[str, Any], ctx: JobContext) -> Any:
        return await ctx.effect("report.push", "same", slow_post)

    first = await driver.enqueue("report.twice", {"n": 1}, tenant_id=None)
    second = await driver.enqueue("report.twice", {"n": 2}, tenant_id=None)
    worker = Worker(driver, [twice], WorkerOptions(clock=clock, concurrency=2))
    run = asyncio.create_task(worker.run_once())
    await entered.wait()
    for _ in range(5):
        await asyncio.sleep(0)
    go.set()
    await run
    assert {driver.jobs[first].state, driver.jobs[second].state} == {"succeeded", "queued"}
    await worker.run_once()
    assert provider.keys == ["same"]
    assert driver.jobs[first].result == driver.jobs[second].result == {"report_id": "r-1"}


async def test_holds_the_quota_through_the_effect(clock: FakeClock) -> None:
    quota = Quota()
    provider = Provider(fail=[Refused("no"), Unclear("timeout")])
    driver = FakeQueueDriver(clock)
    items = [{"policy": "exports.daily", "subject": "tenant-1"}]

    @job("report.quota")
    async def send(p: dict[str, Any], ctx: JobContext) -> Any:
        return await ctx.effect("report.push", p["key"], provider.send, quota=items)

    worker = Worker(driver, [send], WorkerOptions(clock=clock, quota=quota))
    for key in ("q1", "q2", "q3"):
        await driver.enqueue("report.quota", {"key": key}, tenant_id=None)
        await worker.run_once()
    assert (quota.released, quota.committed) == (["hold-1"], ["hold-3"])
    uncertain = [e for e in driver.effects.rows.values() if e.state == "uncertain"]
    assert [e.payload["quota_hold"] for e in uncertain] == ["hold-2"]
    assert quota.owners == [e.id for e in driver.effects.rows.values()]
    assert quota.items == [[{"policy": "exports.daily", "subject": "tenant-1", "cost": 1}]] * 3


async def test_waits_without_a_call_when_the_quota_refuses(clock: FakeClock) -> None:
    provider = Provider()
    driver = FakeQueueDriver(clock)

    @job("report.full")
    async def send(p: dict[str, Any], ctx: JobContext) -> Any:
        return await ctx.effect("report.push", "f", provider.send, quota=[QuotaItem("d", "s")])

    job_id = await driver.enqueue("report.full", {}, tenant_id=None)
    await Worker(driver, [send], WorkerOptions(clock=clock, quota=Quota(refuse=True))).run_once()
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.attempts, provider.keys) == ("waiting", 0, [])
    assert stored.lease_until == clock.now() + timedelta(milliseconds=60_000)


async def test_keeps_the_hold_of_an_effect_that_the_sweeper_made_uncertain(
    clock: FakeClock,
) -> None:
    quota = Quota()
    driver = FakeQueueDriver(clock)

    async def late_refusal(key: str) -> None:
        await clock.advance(31)
        await driver.sweep()
        raise Refused("too late to say no")

    @job("report.late_refusal")
    async def send(p: dict[str, Any], ctx: JobContext) -> Any:
        return await ctx.effect("report.push", "lr", late_refusal, quota=[QuotaItem("d", "s")])

    job_id = await driver.enqueue("report.late_refusal", {}, tenant_id=None)
    options = WorkerOptions(clock=clock, quota=quota, heartbeat_ms=3_600_000)
    await Worker(driver, [send], options).run_once()
    [effect] = driver.effects.rows.values()
    assert (effect.state, quota.released, quota.committed) == ("uncertain", [], [])
    assert driver.jobs[job_id].state == "waiting"


def start_of(state: str | None, policy: Policy) -> str:
    """What ``decide`` does with a row in ``state``: saved, wait or call."""
    row = None
    if state is not None:
        row = Effect("e1", "j1", "report.push", "k", state, policy, {}, {}, None, 1, 0, None, None)
    try:
        found = decide(row, EffectOptions(policy))
    except WaitFor:
        return "wait"
    return "call" if found is None else "saved"


def test_starts_each_effect_as_the_start_rule_of_the_contract_says() -> None:
    verbs = {"Return": "saved", "No call": "wait", "Call again": "call", "Move to": "call"}
    seen: set[tuple[str | None, str]] = set()
    for action in CONTRACT["x-rules"]["start"]["actions"]:
        want = next(v for k, v in verbs.items() if action["action"].startswith(k))
        for name in action["row"].replace(" or ", ", ").split(", "):
            state = None if name == "none" else name
            for policy in action["policies"]:
                seen.add((state, policy))
                assert (state, policy, start_of(state, policy)) == (state, policy, want)
    assert seen == {(s, p) for s in (None, *EFFECT_STATES) for p in POLICIES}

"""The lease loss sweep of the fake driver, the twin of the postgres sweep."""

from __future__ import annotations

import uuid

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import Effect, FakeQueueDriver, LeaseLossPolicy, LostLease, settled_event
from launchwright.testing import FakeClock

from ....support.effect_moves import NAME, Seeded, contract_pairs, observed_pairs

KIND = "report.send"
PATTERN = "report.*"


async def test_moves_effects_only_by_the_transitions_of_the_contract(clock: FakeClock) -> None:
    async def seed(state: str | None) -> Seeded:
        driver = FakeQueueDriver(clock)
        await driver.enqueue(KIND, {}, tenant_id=None)
        [job] = await driver.claim([KIND], "w1", 30_000, 1)
        if state is not None:
            fields = ("e1", job.id, NAME, "k1", state, "reconcile", {}, None, None, 0, 0)
            driver.effects.rows["e1"] = Effect(*fields, None, "w1")
        return Seeded(driver.effects, "e1", job.id, "w1", "k1")

    assert await observed_pairs(seed) == contract_pairs("worker", "sweeper", "reconciler")


async def lose_lease(driver: FakeQueueDriver, clock: FakeClock, policy: LeaseLossPolicy) -> str:
    [job] = await driver.claim([KIND], "w1", 1_000, 1)
    await clock.advance(2)
    await driver.sweep({KIND: policy})
    return job.id


async def test_gives_the_attempt_back_and_counts_a_lease_loss(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await lose_lease(driver, clock, LeaseLossPolicy())
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.attempts, stored.job.lease_losses) == ("queued", 0, 1)
    assert stored.job.generation == 1


async def test_kills_the_job_at_the_third_lease_loss(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    for _ in range(3):
        await lose_lease(driver, clock, LeaseLossPolicy())
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.lease_losses) == ("dead", 3)
    assert stored.job.last_error == "lease lost 3 times"


async def test_holds_a_job_of_a_hold_kind_for_an_operator(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await lose_lease(driver, clock, LeaseLossPolicy("hold"))
    stored = driver.jobs[job_id]
    assert (stored.state, stored.lease_owner) == ("waiting", f"job.held:{job_id}")


async def test_kills_a_job_of_a_fail_kind_at_the_first_loss(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await lose_lease(driver, clock, LeaseLossPolicy("fail"))
    assert driver.jobs[job_id].state == "dead"


async def test_moves_a_submitted_effect_to_uncertain_and_the_job_to_wait(
    clock: FakeClock,
) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    [job] = await driver.claim([KIND], "w1", 1_000, 1)
    effect = await driver.effects.submit("e1", job.id, "w1", "report.push", "k", "reconcile", {},
                                         ["reserved", "failed"])
    assert effect is not None
    await clock.advance(2)
    await driver.sweep()
    stored = driver.jobs[job_id]
    assert driver.effects.rows["e1"].state == "uncertain"
    assert (stored.state, stored.lease_owner, stored.job.attempts) == (
        "waiting",
        settled_event("e1"),
        0,
    )


async def test_saves_the_result_of_a_completed_job(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await driver.claim([KIND], "w1", 1_000, 1)
    await driver.complete(job_id, "w1", {"report_id": "p1"})
    assert driver.jobs[job_id].result == {"report_id": "p1"}


async def test_requeues_the_job_of_an_idempotent_effect_by_its_lease_loss_policy(
    clock: FakeClock,
) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    [job] = await driver.claim([KIND], "w1", 1_000, 1)
    allowed = ["reserved", "failed", "submitted", "uncertain"]
    await driver.effects.submit("e2", job.id, "w1", "report.push", "k", "idempotent", {}, allowed)
    await clock.advance(2)
    await driver.sweep()
    stored = driver.jobs[job_id]
    assert driver.effects.rows["e2"].state == "uncertain"
    assert (stored.state, stored.lease_owner, stored.job.attempts, stored.job.lease_losses) == (
        "queued",
        None,
        0,
        1,
    )
    assert await driver.effects.escalated(10) == []


async def test_leaves_the_expired_lease_of_a_kind_that_the_policies_do_not_name(
    clock: FakeClock,
) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await driver.claim([KIND], "w1", 1_000, 1)
    await clock.advance(2)
    assert await driver.sweep({"other.kind": LeaseLossPolicy("fail")}) == 0
    assert driver.jobs[job_id].state == "running"
    assert await driver.sweep({KIND: LeaseLossPolicy("hold")}) == 1
    assert driver.jobs[job_id].lease_owner == f"job.held:{job_id}"


async def test_refuses_a_fail_after_the_lease_ended(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await driver.claim([KIND], "w1", 1_000, 1)
    await clock.advance(2)
    with pytest.raises(LaunchwrightError) as caught:
        await driver.fail(job_id, "RuntimeError: late", clock.now(), "w1")
    stored = driver.jobs[job_id]
    found = (caught.value.code, stored.state, stored.job.attempts)
    assert found == ("queue.job.state", "running", 1)


async def test_stops_a_running_job_with_a_cancel_request(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await driver.claim([KIND], "w1", 1_000, 1)
    with pytest.raises(LaunchwrightError) as caught:
        await driver.stop_cancelled(job_id, "w1")
    driver.jobs[job_id].cancel_requested = True
    await driver.stop_cancelled(job_id, "w1")
    stored = driver.jobs[job_id]
    assert (caught.value.code, stored.state, stored.lease_owner) == (
        "queue.job.state",
        "cancelled",
        None,
    )


async def test_calls_the_lease_lost_hook_with_the_job_after_the_sweep(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {"binding": "b-7"}, tenant_id=None)
    await driver.claim([KIND], "w1", 1_000, 1)
    await clock.advance(2)
    lost: list[LostLease] = []
    await driver.sweep({KIND: LeaseLossPolicy("hold")}, lost.append)
    assert lost == [LostLease(job_id, KIND, {"binding": "b-7"}, None, "waiting", 1, "w1")]


async def test_keeps_a_caller_job_id_and_returns_it_on_a_second_enqueue(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    chosen = str(uuid.uuid4())
    first = await driver.enqueue(KIND, {"n": 1}, tenant_id=None, id=chosen)
    second = await driver.enqueue(KIND, {"n": 2}, tenant_id=None, id=chosen)
    with pytest.raises(LaunchwrightError) as other:
        await driver.enqueue("report.other", {}, tenant_id=None, id=chosen)
    assert (first, second, len(driver.jobs), other.value.code) == (
        chosen,
        chosen,
        1,
        "queue.enqueue.row",
    )


async def test_saves_state_data_for_the_next_claim_of_the_job(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    [first] = await driver.claim([KIND], "w1", 30_000, 1)
    await driver.save_state(job_id, {"step": 2}, "w1")
    await driver.fail(job_id, "RuntimeError: x", clock.now(), "w1")
    [second] = await driver.claim([KIND], "w1", 30_000, 1)
    assert (first.state_data, second.state_data) == (None, {"step": 2})


async def test_gives_a_job_with_affinity_only_to_a_claim_of_that_affinity(
    clock: FakeClock,
) -> None:
    driver = FakeQueueDriver(clock)
    pinned = await driver.enqueue(KIND, {}, tenant_id=None, affinity="host-1")
    free = await driver.enqueue(KIND, {}, tenant_id=None)
    plain = await driver.claim([KIND], "w1", 30_000, 10)
    other = await driver.claim([KIND], "w2", 30_000, 10, affinity="host-2")
    mine = await driver.claim([KIND], "w3", 30_000, 10, affinity="host-1")
    assert ([j.id for j in plain], other, [j.id for j in mine]) == ([free], [], [pinned])


async def test_sets_the_priority_of_the_jobs_that_a_resume_wakes(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await driver.claim([KIND], "w1", 30_000, 1)
    await driver.suspend(job_id, "pool.ready:1", owner="w1")
    assert await driver.resume("pool.ready:1", priority=10) == 1
    stored = driver.jobs[job_id]
    assert (stored.state, stored.job.priority) == ("queued", 10)


async def test_runs_the_operator_controls_as_the_postgres_driver_does(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    job_id = await driver.enqueue(KIND, {}, tenant_id=None)
    await driver.pause(job_id)
    paused = (driver.jobs[job_id].state, await driver.claim([KIND], "w1", 30_000, 1))
    await driver.unpause(job_id)
    await driver.pause_kind(PATTERN, "admin-1", "provider outage")
    kind_paused = await driver.claim([KIND], "w1", 30_000, 1)
    assert await driver.unpause_kind(PATTERN)
    [claimed] = await driver.claim([KIND], "w1", 30_000, 1)
    assert await driver.cancel(job_id) == "requested"
    await driver.fail(job_id, "RuntimeError: x", None, "w1")
    await driver.replay(job_id)
    stored = driver.jobs[job_id]
    assert (paused, kind_paused, claimed.id) == (("paused", []), [], job_id)
    assert (stored.state, stored.job.attempts, await driver.cancel(job_id)) == (
        "queued",
        0,
        "cancelled",
    )

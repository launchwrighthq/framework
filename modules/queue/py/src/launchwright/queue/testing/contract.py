"""The contract suite of the ``queue`` driver kind. It has the same cases as the TS suite.

A project runs it on its own driver:
``test_my_driver = contract_tests(QUEUE_CONTRACT, MyDriver)``.
"""

import uuid
from collections.abc import Awaitable
from datetime import timedelta
from typing import Any

from launchwright.db import as_tenant
from launchwright.kernel import Clock, LaunchwrightError, SystemClock, module_fixture
from launchwright.kernel.testing import ContractCase, define_contract
from launchwright.queue.drivers.queue.contract import (
    DEAD_LETTER,
    DEDUPE,
    DELAY,
    EXACTLY_ONCE_WINDOW,
    PRIORITY,
    QUEUE_SPEC_VERSION,
    WAIT,
    ClaimedJob,
    QueueDriver,
    WaitingQueueDriver,
    job_dedupe_key,
)

TENANT = "0190f0f0-0000-7000-8000-0000000000aa"
OTHER_TENANT = "0190f0f0-0000-7000-8000-0000000000bb"


def _clock(d: QueueDriver) -> Clock:
    """The clock of the driver: its own ``clock``, else the system clock."""
    own: Clock | None = getattr(d, "clock", None)
    return own if own is not None else SystemClock()


def _kind() -> str:
    return f"contract.k{uuid.uuid4().hex[:12]}"


async def _code(call: Awaitable[Any]) -> str:
    try:
        await call
    except LaunchwrightError as error:
        return error.code
    raise AssertionError("expected a LaunchwrightError")


async def _claim_until(
    d: QueueDriver,
    kinds: list[str],
    want: int,
    *,
    owner: str = "w1",
    lease_ms: int = 5_000,
    affinity: list[str] | None = None,
) -> list[ClaimedJob]:
    out: list[ClaimedJob] = []
    for _ in range(40):
        out += await d.claim(kinds, owner, lease_ms, want - len(out), affinity=affinity)
        if len(out) >= want:
            break
        await d.sweep()
        await _clock(d).sleep(0.05)
    return out


async def enqueue_and_claim(d: QueueDriver) -> None:
    k = _kind()
    payload = {"text": "hi", "n": 2, "list": [1, {"deep": True}], "none": None}
    job_id = await d.enqueue(k, payload, tenant_id=TENANT)
    [job] = await _claim_until(d, [k], 1)
    assert (job.id, job.kind, job.payload, job.tenant_id) == (job_id, k, payload, TENANT)
    assert (job.attempts, job.max_attempts, job.last_error) == (1, 5, None)
    await d.complete(job_id)


async def system_job(d: QueueDriver) -> None:
    k = _kind()
    await d.enqueue(k, {}, tenant_id=None)
    [job] = await _claim_until(d, [k], 1)
    assert job.tenant_id is None
    await d.complete(job.id)


async def leased_not_claimed_again(d: QueueDriver) -> None:
    k = _kind()
    await d.enqueue(k, {}, tenant_id=None)
    [job] = await _claim_until(d, [k], 1, owner="w1")
    await d.sweep()
    assert await d.claim([k], "w2", 5_000, 10) == []
    await d.complete(job.id, "w1")


async def kinds_and_limit(d: QueueDriver) -> None:
    a, b = _kind(), _kind()
    for i in range(3):
        await d.enqueue(a, {"i": i}, tenant_id=None)
    other = await d.enqueue(b, {}, tenant_id=None)
    first = await _claim_until(d, [a], 2)
    assert len(first) == 2 and all(j.kind == a for j in first)
    rest = await _claim_until(d, [a], 1)
    assert len(rest) == 1
    assert await d.claim([a], "w1", 5_000, 10) == []
    for j in [*first, *rest]:
        await d.complete(j.id)
    [b_job] = await _claim_until(d, [b], 1)
    assert b_job.id == other
    await d.complete(other)


async def complete_twice(d: QueueDriver) -> None:
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await _claim_until(d, [k], 1)
    await d.complete(job_id)
    assert await _code(d.complete(job_id)) == "queue.job.state"
    await d.sweep()
    assert await d.claim([k], "w1", 5_000, 10) == []


async def other_owner(d: QueueDriver) -> None:
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await _claim_until(d, [k], 1, owner="w1")
    assert await _code(d.complete(job_id, "w2")) == "queue.job.state"
    assert await _code(d.fail(job_id, "Error: x", None, "w2")) == "queue.job.state"
    assert await _code(d.heartbeat(job_id, 5_000, "w2")) == "queue.job.state"
    await d.complete(job_id, "w1")


async def retry(d: QueueDriver) -> None:
    k = _kind()
    job_id = await d.enqueue(k, {"a": 1}, tenant_id=TENANT)
    await _claim_until(d, [k], 1)
    await d.fail(job_id, "Error: boom", _clock(d).now())
    [again] = await _claim_until(d, [k], 1)
    assert (again.id, again.attempts, again.last_error) == (job_id, 2, "Error: boom")
    assert again.payload == {"a": 1}
    await d.complete(job_id)


async def dead_without_retry(d: QueueDriver) -> None:
    k = _kind()
    job_id = await d.enqueue(k, {"b": 2}, tenant_id=None)
    await _claim_until(d, [k], 1)
    await d.fail(job_id, "PermanentJobError: no")
    await d.sweep()
    assert await d.claim([k], "w1", 5_000, 10) == []
    if d.supports(DEAD_LETTER):
        dead = {j.id: j for j in await d.dead_letters(1000)}
        assert dead[job_id].last_error == "PermanentJobError: no"
        assert dead[job_id].attempts == 1


async def dead_on_last_attempt(d: QueueDriver) -> None:
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None, max_attempts=2)
    await _claim_until(d, [k], 1)
    await d.fail(job_id, "Error: one", _clock(d).now())
    [second] = await _claim_until(d, [k], 1)
    assert (second.attempts, second.max_attempts) == (2, 2)
    await d.fail(job_id, "Error: two", _clock(d).now())
    await d.sweep()
    assert await d.claim([k], "w1", 5_000, 10) == []
    if d.supports(DEAD_LETTER):
        dead = {j.id: j for j in await d.dead_letters(1000)}
        assert (dead[job_id].last_error, dead[job_id].attempts) == ("Error: two", 2)


async def lease_expiry(d: QueueDriver) -> None:
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await _claim_until(d, [k], 1, owner="w1", lease_ms=300)
    await _clock(d).sleep(0.4)
    [again] = await _claim_until(d, [k], 1, owner="w2")
    # A lease loss gives the attempt back and counts in lease_losses.
    assert (again.id, again.attempts, again.lease_losses) == (job_id, 1, 1)
    assert await _code(d.complete(job_id, "w1")) == "queue.job.state"
    await d.complete(job_id, "w2")


async def heartbeat_keeps_lease(d: QueueDriver) -> None:
    # The sleep only has a lower bound, so a slow host can only make it longer: the claimed lease
    # has ended, and the heartbeat lease of 60 s has not.
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await _claim_until(d, [k], 1, owner="w1", lease_ms=400)
    await d.heartbeat(job_id, 60_000, "w1")
    await _clock(d).sleep(0.5)
    await d.sweep()
    assert await d.claim([k], "w2", 5_000, 10) == []
    await d.complete(job_id, "w1")


async def delay(d: QueueDriver) -> None:
    # The job that waits is due in an hour, so no host is slow enough to make it due. The job of
    # the second kind shows that a run time that passed makes the job due.
    k, later = _kind(), _kind()
    run_at = _clock(d).now() + timedelta(milliseconds=600)
    if not d.supports(DELAY):
        assert await _code(d.enqueue(k, {}, tenant_id=None, run_at=run_at)) == "queue.capability"
        return
    await d.enqueue(later, {}, tenant_id=None, run_at=_clock(d).now() + timedelta(hours=1))
    job_id = await d.enqueue(k, {}, tenant_id=None, run_at=run_at)
    await d.sweep()
    assert await d.claim([later], "w1", 5_000, 10) == []
    await _clock(d).sleep(0.7)
    [job] = await _claim_until(d, [k], 1)
    assert job.id == job_id
    await d.complete(job_id)


async def priority(d: QueueDriver) -> None:
    k = _kind()
    if not d.supports(PRIORITY):
        assert await _code(d.enqueue(k, {}, tenant_id=None, priority=5)) == "queue.capability"
        return
    low = await d.enqueue(k, {}, tenant_id=None, priority=-1)
    mid = await d.enqueue(k, {}, tenant_id=None)
    high = await d.enqueue(k, {}, tenant_id=None, priority=10)
    order = [(await _claim_until(d, [k], 1))[0].id for _ in range(3)]
    assert order == [high, mid, low]
    for job_id in order:
        await d.complete(job_id)


async def dedupe(d: QueueDriver) -> None:
    k = _kind()
    if not d.supports(DEDUPE):
        if not d.supports(EXACTLY_ONCE_WINDOW):
            code = await _code(d.enqueue(k, {}, tenant_id=None, dedupe_key="x"))
            assert code == "queue.capability"
        return
    first = await d.enqueue(k, {"n": 1}, tenant_id=None, dedupe_key="order-7")
    assert await d.enqueue(k, {"n": 2}, tenant_id=None, dedupe_key="order-7") == first
    other = await d.enqueue(k, {"n": 3}, tenant_id=None, dedupe_key="order-8")
    assert other != first
    claimed = await _claim_until(d, [k], 2)
    assert sorted(j.id for j in claimed) == sorted([first, other])
    assert await d.enqueue(k, {"n": 4}, tenant_id=None, dedupe_key="order-7") == first
    for j in claimed:
        await d.complete(j.id)
    later = await d.enqueue(k, {"n": 5}, tenant_id=None, dedupe_key="order-7")
    assert later != first
    [job] = await _claim_until(d, [k], 1)
    await d.complete(job.id)


async def dedupe_per_tenant(d: QueueDriver) -> None:
    k = _kind()

    async def send(tenant_id: str | None) -> str:
        return await d.enqueue(k, {"tenant": tenant_id}, tenant_id=tenant_id, dedupe_key="daily")

    if not d.supports(DEDUPE) and not d.supports(EXACTLY_ONCE_WINDOW):
        assert await _code(send(TENANT)) == "queue.capability"
        return
    owners = {await send(owner): owner for owner in (TENANT, OTHER_TENANT, None)}
    assert len(owners) == 3
    assert owners[await send(TENANT.upper())] == TENANT
    claimed = await _claim_until(d, [k], 3)
    assert {j.id: j.tenant_id for j in claimed} == owners
    for j in claimed:
        assert j.payload == {"tenant": owners[j.id]}
        assert j.dedupe_key == job_dedupe_key(owners[j.id], "daily")
        await d.complete(j.id)


async def ambient_tenant(d: QueueDriver) -> None:
    k = _kind()
    with as_tenant(TENANT):
        own = await d.enqueue(k, {}, tenant_id=None)
        with as_tenant(None):
            system = await d.enqueue(k, {}, tenant_id=None)
    claimed = await _claim_until(d, [k], 2)
    assert {j.id: j.tenant_id for j in claimed} == {own: TENANT, system: None}
    for j in claimed:
        await d.complete(j.id)


async def invalid_input(d: QueueDriver) -> None:
    assert await _code(d.enqueue("nodot", {}, tenant_id=None)) == "queue.enqueue.invalid"
    bad_priority = d.enqueue(_kind(), {}, tenant_id=None, priority=40_000)
    assert await _code(bad_priority) == "queue.enqueue.invalid"
    bad_payload = d.enqueue(_kind(), [1, 2], tenant_id=None)  # type: ignore[arg-type]
    assert await _code(bad_payload) == "queue.enqueue.invalid"
    bad_attempts = d.enqueue(_kind(), {}, tenant_id=None, max_attempts=0)
    assert await _code(bad_attempts) == "queue.enqueue.invalid"


async def wake_claim_without_kinds(d: QueueDriver) -> None:
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    wait_job = getattr(d, "wait_job", None)
    if wait_job is not None:
        assert await wait_job(None, [], "w1", 5_000, 0) is None
    claim_one = getattr(d, "claim_one", None)
    if claim_one is not None:
        assert await claim_one(job_id, 0, [], "w1", 5_000) is None
    [job] = await _claim_until(d, [k], 1)
    assert (job.id, job.attempts) == (job_id, 1)
    await d.complete(job_id)


async def wake_of_another_kind(d: QueueDriver) -> None:
    mine, other = _kind(), _kind()
    job_id = await d.enqueue(other, {}, tenant_id=None)
    wait_job = getattr(d, "wait_job", None)
    if wait_job is not None:
        # More rounds than the delivery limit of a broker: a wake that goes back is a new message.
        for _ in range(8):
            assert await wait_job(None, [mine], "w1", 5_000, 0) is None
        job = await wait_job(None, [other], "w2", 5_000, 0)
        assert job is not None
    else:
        assert await d.claim([mine], "w1", 5_000, 1) == []
        [job] = await _claim_until(d, [other], 1, owner="w2")
    assert (job.id, job.attempts) == (job_id, 1)
    await d.complete(job_id)


CASES = module_fixture("launchwright.queue", "contract")

QUEUE_CONTRACT = define_contract(
    "queue",
    QUEUE_SPEC_VERSION,
    [
        ContractCase(
            "enqueue returns an id, and claim returns the job with attempts 1", enqueue_and_claim
        ),
        ContractCase("a system job has no tenant", system_job),
        ContractCase(
            "a claimed job is not claimed again while its lease runs", leased_not_claimed_again
        ),
        ContractCase("claim takes only the given kinds and at most limit jobs", kinds_and_limit),
        ContractCase(
            "complete ends the job, and a second complete fails with queue.job.state",
            complete_twice,
        ),
        ContractCase(
            "complete, fail and heartbeat with another owner fail with queue.job.state", other_owner
        ),
        ContractCase(
            "fail with a retry time makes the job due again with attempts 2 and the last error set",
            retry,
        ),
        ContractCase(
            "fail without a retry time makes the job dead with the last error", dead_without_retry
        ),
        ContractCase(
            "fail with a retry time on the last attempt makes the job dead", dead_on_last_attempt
        ),
        ContractCase("a job whose lease ends is claimed again with attempts 2", lease_expiry),
        ContractCase("heartbeat keeps the lease", heartbeat_keeps_lease),
        ContractCase(
            "a job with a run time in the future waits, or the driver refuses it without delay",
            delay,
        ),
        ContractCase(
            "a higher priority runs first, or the driver refuses a priority without the capability",
            priority,
        ),
        ContractCase(
            "a dedupe key returns the live job, or the driver refuses it without dedupe", dedupe
        ),
        ContractCase(
            "a dedupe key belongs to its tenant, or the driver refuses it without dedupe",
            dedupe_per_tenant,
        ),
        ContractCase("an enqueue that names no tenant stores the ambient tenant", ambient_tenant),
        ContractCase(
            "an invalid kind, priority or payload fails with queue.enqueue.invalid", invalid_input
        ),
        ContractCase(
            "a wake claim with no kinds claims nothing and leaves the job queued",
            wake_claim_without_kinds,
        ),
        ContractCase(
            "a wake of a kind that the claim leaves out stays for a worker of that kind",
            wake_of_another_kind,
        ),
    ],
    cases_file=CASES / "queue.cases.json",
)


async def suspend_and_resume(d: QueueDriver) -> None:
    if not d.supports(WAIT):
        return
    assert isinstance(d, WaitingQueueDriver)
    k, event = _kind(), f"compute.call:{uuid.uuid4().hex}"
    job_id = await d.enqueue(k, {}, tenant_id=None)
    [job] = await _claim_until(d, [k], 1)
    await d.suspend(job.id, event, owner="w1")
    await d.sweep()
    assert await d.claim([k], "w1", 5_000, 1) == []
    assert await _code(d.complete(job.id)) == "queue.job.state"
    assert await d.resume(f"{event}-other") == 0
    assert await d.resume(event) == 1
    [again] = await _claim_until(d, [k], 1)
    assert (again.id, again.attempts) == (job_id, 1)
    await d.complete(again.id)
    assert await d.resume(event) == 0


async def resume_before_suspend(d: QueueDriver) -> None:
    if not d.supports(WAIT):
        return
    assert isinstance(d, WaitingQueueDriver)
    k, event = _kind(), f"compute.call:{uuid.uuid4().hex}"
    job_id = await d.enqueue(k, {}, tenant_id=None)
    [job] = await _claim_until(d, [k], 1)
    assert await d.resume(event) == 0
    await d.suspend(job.id, event, owner="w1")
    [again] = await _claim_until(d, [k], 1)
    assert (again.id, again.attempts) == (job_id, 1)
    await d.complete(again.id)


async def wait_ends_at_until(d: QueueDriver) -> None:
    if not d.supports(WAIT):
        return
    assert isinstance(d, WaitingQueueDriver)
    k = _kind()
    await d.enqueue(k, {}, tenant_id=None)
    [job] = await _claim_until(d, [k], 1)
    past = _clock(d).now() - timedelta(seconds=5)
    await d.suspend(job.id, "never", until=past)
    [again] = await _claim_until(d, [k], 1)
    assert again.id == job.id
    await d.complete(again.id)


async def suspend_needs_the_lease(d: QueueDriver) -> None:
    if not d.supports(WAIT):
        return
    assert isinstance(d, WaitingQueueDriver)
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    assert await _code(d.suspend(job_id, "e1")) == "queue.job.state"
    [job] = await _claim_until(d, [k], 1, owner="w1")
    assert await _code(d.suspend(job.id, "e1", owner="w2")) == "queue.job.state"
    assert await _code(d.suspend(job.id, "")) == "queue.wait.event"
    await d.complete(job.id)


async def waiting_job_keeps_its_dedupe_key(d: QueueDriver) -> None:
    if not d.supports(WAIT) or not d.supports(DEDUPE):
        return
    assert isinstance(d, WaitingQueueDriver)
    k = _kind()
    first = await d.enqueue(k, {}, tenant_id=None, dedupe_key="one")
    [job] = await _claim_until(d, [k], 1)
    await d.suspend(job.id, "e-dedupe")
    assert await d.enqueue(k, {}, tenant_id=None, dedupe_key="one") == first


#: The cases of the capability ``wait``. The TS driver kind has no waiting state yet, so they
#: have their own kind and cases file.
QUEUE_WAIT_CONTRACT = define_contract(
    "queue.wait",
    QUEUE_SPEC_VERSION,
    [
        ContractCase(
            "a suspended job waits until its event resumes it, and the wait costs no attempt",
            suspend_and_resume,
        ),
        ContractCase(
            "a resume that comes before the suspend makes the job due at once",
            resume_before_suspend,
        ),
        ContractCase("a wait with an end time ends at that time", wait_ends_at_until),
        ContractCase(
            "suspend needs the lease and an event, else it fails", suspend_needs_the_lease
        ),
        ContractCase("a waiting job keeps its dedupe key live", waiting_job_keeps_its_dedupe_key),
    ],
    cases_file=CASES / "wait.cases.json",
)


async def affinity_set(d: QueueDriver) -> None:
    k = _kind()
    pinned = await d.enqueue(k, {}, tenant_id=None, affinity="h2")
    assert await d.claim([k], "w1", 5_000, 10, affinity=["h1"]) == []
    claim_one = getattr(d, "claim_one", None)
    if claim_one is not None:
        assert await claim_one(pinned, 0, [k], "w1", 5_000, affinity=["h1"]) is None
    [job] = await _claim_until(d, [k], 1, affinity=["h1", "h2"])
    assert (job.id, job.affinity) == (pinned, "h2")
    await d.complete(job.id)


async def empty_affinity_set(d: QueueDriver) -> None:
    k = _kind()
    await d.enqueue(k, {}, tenant_id=None, affinity="h1")
    free = await d.enqueue(k, {}, tenant_id=None)
    [job] = await _claim_until(d, [k], 1, affinity=[])
    assert job.id == free
    assert await d.claim([k], "w1", 5_000, 10, affinity=[]) == []
    await d.complete(free)


async def only_affinity(d: QueueDriver) -> None:
    k = _kind()
    free = await d.enqueue(k, {}, tenant_id=None)
    pinned = await d.enqueue(k, {}, tenant_id=None, affinity="h1")
    assert await d.claim([k], "w1", 5_000, 10, affinity=["h2"], only_affinity=True) == []
    claim_one = getattr(d, "claim_one", None)
    if claim_one is not None:
        taken = await claim_one(free, 0, [k], "w1", 5_000, affinity=["h1"], only_affinity=True)
        assert taken is None
    jobs = await d.claim([k], "w1", 5_000, 10, affinity=["h1"], only_affinity=True)
    assert [job.id for job in jobs] == [pinned]
    [other] = await d.claim([k], "w1", 5_000, 10, affinity=["h1"])
    assert other.id == free
    await d.complete(pinned)
    await d.complete(free)


async def wait_only_affinity(d: QueueDriver) -> None:
    k = _kind()
    free = await d.enqueue(k, {}, tenant_id=None)
    wait_job = getattr(d, "wait_job", None)
    if wait_job is not None:
        found = await wait_job(None, [k], "w1", 5_000, 1, affinity=["h1"], only_affinity=True)
        assert found is None
    [job] = await d.claim([k], "w1", 5_000, 10)
    assert job.id == free
    await d.complete(free)


#: The cases of a claim with a set of affinities. A TS worker claims only the jobs with no
#: affinity, so they have their own kind and cases file.
QUEUE_AFFINITY_CONTRACT = define_contract(
    "queue.affinity",
    QUEUE_SPEC_VERSION,
    [
        ContractCase(
            "a job with an affinity goes to a claim whose set holds it, and to no other claim",
            affinity_set,
        ),
        ContractCase(
            "an empty affinity set claims only the jobs with no affinity", empty_affinity_set
        ),
        ContractCase(
            "an affinity-only claim leaves the jobs with no affinity", only_affinity
        ),
        ContractCase(
            "an affinity-only wait leaves a job with no affinity to the next claim",
            wait_only_affinity,
        ),
    ],
    cases_file=CASES / "affinity.cases.json",
)

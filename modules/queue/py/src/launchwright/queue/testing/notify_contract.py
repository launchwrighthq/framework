"""The contract suite of ``notify``: the end of a job resumes its event. TS twin:
``testing/notify-contract.mts``. A driver without ``NOTIFY`` refuses the event in each case."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from launchwright.kernel.testing import ContractCase, define_contract
from launchwright.queue.drivers.queue.contract import (
    NOTIFY,
    QUEUE_SPEC_VERSION,
    LeaseLossPolicy,
    QueueDriver,
    WaitingQueueDriver,
)
from launchwright.queue.testing.contract import CASES, _claim_until, _clock, _code, _kind


@dataclass(frozen=True)
class _Job:
    """A job of a case: its kind and its id."""

    kind: str
    id: str


def _event() -> str:
    return f"contract.done:{uuid.uuid4().hex}"


async def _notifies(d: QueueDriver) -> bool:
    """True when the driver has ``NOTIFY``; else check that it refuses a ``notify`` event."""
    if d.supports(NOTIFY):
        return True
    refused = d.enqueue(_kind(), {}, tenant_id=None, notify=_event())
    assert await _code(refused) == "queue.capability"
    return False


async def _waiter(d: QueueDriver, event: str) -> _Job:
    """A job that suspends on ``event``, and is not claimable until a resume."""
    assert isinstance(d, WaitingQueueDriver)
    k = _kind()
    job_id = await d.enqueue(k, {}, tenant_id=None)
    await _claim_until(d, [k], 1, owner="waiter")
    await d.suspend(job_id, event, owner="waiter")
    return _Job(k, job_id)


async def _woken(d: QueueDriver, w: _Job) -> None:
    """Check that the job is claimable now, and complete it."""
    [job] = await _claim_until(d, [w.kind], 1)
    assert job.id == w.id
    await d.complete(w.id)


async def _notifying(d: QueueDriver, event: str, **options: Any) -> _Job:
    """Enqueue a job with ``notify`` and claim it as ``w1``."""
    k = _kind()
    lease_ms = options.pop("lease_ms", 5_000)
    job_id = await d.enqueue(k, {}, tenant_id=None, notify=event, **options)
    await _claim_until(d, [k], 1, lease_ms=lease_ms)
    return _Job(k, job_id)


async def resumes_on_success(d: QueueDriver) -> None:
    if not await _notifies(d):
        return
    event = _event()
    w = await _waiter(d, event)
    job = await _notifying(d, event)
    assert await d.claim([w.kind], "w1", 5_000, 10) == []
    await d.complete(job.id, "w1")
    await _woken(d, w)


async def resumes_on_dead(d: QueueDriver) -> None:
    if not await _notifies(d):
        return
    event = _event()
    w = await _waiter(d, event)
    job = await _notifying(d, event, max_attempts=1)
    await d.fail(job.id, "Error: boom", owner="w1")
    await _woken(d, w)


async def resumes_on_sweep(d: QueueDriver) -> None:
    if not await _notifies(d):
        return
    event = _event()
    w = await _waiter(d, event)
    job = await _notifying(d, event, lease_ms=100)
    await _clock(d).sleep(0.2)
    await d.sweep({job.kind: LeaseLossPolicy(mode="fail", max_losses=3)})
    await _woken(d, w)


async def resumes_on_cancel(d: QueueDriver) -> None:
    if not await _notifies(d):
        return
    cancel = getattr(d, "cancel", None)
    if cancel is None:
        return
    event = _event()
    w = await _waiter(d, event)
    job_id = await d.enqueue(_kind(), {}, tenant_id=None, notify=event)
    assert await cancel(job_id) == "cancelled"
    await _woken(d, w)


async def keeps_an_early_event(d: QueueDriver) -> None:
    if not await _notifies(d):
        return
    event = _event()
    await d.complete((await _notifying(d, event)).id, "w1")
    await _woken(d, await _waiter(d, event))


async def no_resume_on_retry(d: QueueDriver) -> None:
    if not await _notifies(d):
        return
    event = _event()
    w = await _waiter(d, event)
    job = await _notifying(d, event, max_attempts=3)
    await d.fail(job.id, "Error: once", datetime(2000, 1, 1, tzinfo=UTC), "w1")
    assert await d.claim([w.kind], "w1", 5_000, 10) == []
    # The retry ends the job, so the waiter wakes only then.
    await _woken(d, job)
    await _woken(d, w)


async def refuses_a_bad_event(d: QueueDriver) -> None:
    if not await _notifies(d):
        return
    for event in ("", "e" * 201):
        refused = d.enqueue(_kind(), {}, tenant_id=None, notify=event)
        assert await _code(refused) == "queue.event.invalid"


QUEUE_NOTIFY_CONTRACT = define_contract(
    "queue.notify",
    QUEUE_SPEC_VERSION,
    [
        ContractCase(
            "a job with notify resumes the waiter of its event when it succeeds", resumes_on_success
        ),
        ContractCase(
            "a job with notify resumes the waiter of its event when it goes dead", resumes_on_dead
        ),
        ContractCase(
            "a job with notify resumes the waiter when the lease sweep makes it dead",
            resumes_on_sweep,
        ),
        ContractCase(
            "an operator cancel of a queued job with notify resumes the waiter", resumes_on_cancel
        ),
        ContractCase(
            "a job that ends before the wait keeps its event for the wait", keeps_an_early_event
        ),
        ContractCase(
            "a failed job with an attempt left does not resume its event", no_resume_on_retry
        ),
        ContractCase(
            "a notify event that is not 1 to 200 characters fails with queue.event.invalid",
            refuses_a_bad_event,
        ),
    ],
    cases_file=CASES / "notify.cases.json",
)

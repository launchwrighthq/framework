"""The ``bullmq`` queue driver on Redis. TS twin: ``drivers/queue/bullmq.mts``.

One BullMQ queue per job kind, named the kind, under the key prefix ``prefix``. The job data
holds the job fields that BullMQ does not keep, in the camelCase of TS. BullMQ retries are off
(``attempts: 1``): the driver counts ``attempts`` in the job data. A dead job moves to the queue
``lw.dead_letter``. The package ``bullmq`` loads on the first call.
"""

from __future__ import annotations

import importlib
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from launchwright.kernel import (
    BaseDriver,
    Clock,
    LaunchwrightError,
    SectionModel,
    SystemClock,
    trace_carrier,
)
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

from ...services.lanes import LaneRoutes
from .contract import (
    DEAD_LETTER,
    DEDUPE,
    DELAY,
    PRIORITY,
    QUEUE_SPEC_VERSION,
    ClaimAffinity,
    ClaimedJob,
    DeadJob,
    LeaseLossPolicy,
    LeaseLostHook,
    LostLease,
    affinity_list,
    call_hook,
    check_enqueue,
    check_job_id,
    result_json,
    state_error,
)

DEAD = "lw.dead_letter"
"""The queue of dead jobs. BullMQ has no dead-letter queue, so the driver adds one."""

MAX_STALLED = 2**53 - 1
"""The stall count at which BullMQ fails a job: never, as in TS. The claim counts attempts."""


class BullMqConfig(SectionModel):
    """Config of the ``bullmq`` driver, with the keys of TS. ``url`` is the Redis URL,
    ``prefix`` the BullMQ key prefix, and ``stalledIntervalMs`` the shortest time between two
    stalled checks of one queue."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    url: str = Field(min_length=1)
    prefix: str = Field(default="lw", min_length=1)
    stalled_interval_ms: int = Field(default=5_000, gt=0)


@dataclass(frozen=True)
class _Sdk:
    """The BullMQ classes and the Redis client of a driver."""

    queue: Any
    job: Any
    client: Any


@dataclass(frozen=True)
class _Held:
    """A claimed job, with the lock token of its claim."""

    job: Any
    token: str
    owner: str


def _iso(at: datetime) -> str:
    """``at`` as TS ``toISOString`` writes it: UTC, milliseconds and ``Z``."""
    utc = at.astimezone(UTC)
    return f"{utc.strftime('%Y-%m-%dT%H:%M:%S')}.{utc.microsecond // 1000:03d}Z"


def _lock_error(job_id: str, action: str) -> LaunchwrightError:
    """The error for a lock that BullMQ refused. Python ``bullmq`` raises ``TypeError`` then
    (``Scripts.finishedErrors``)."""
    return LaunchwrightError(
        "queue.job.state",
        f"cannot {action} job {job_id}: BullMQ refused the lock; it was taken, or its lease ended",
        context={"id": job_id, "action": action},
    )


def _missing(capability: str) -> LaunchwrightError:
    return LaunchwrightError(
        "queue.capability",
        f"queue driver 'bullmq' lacks the capability '{capability}'",
        context={"driver": "bullmq", "capability": capability},
    )


def _claimed(kind: str, job: Any, data: Mapping[str, Any]) -> ClaimedJob:
    """The claim of ``job``. A lease loss (a BullMQ stall) gives its attempt back."""
    losses = int(job.stalledCounter)
    return ClaimedJob(
        id=str(job.id),
        kind=kind,
        payload=data["payload"],
        tenant_id=data["tenantId"],
        priority=int(data["priority"]),
        run_at=datetime.fromisoformat(data["runAt"]),
        attempts=max(1, int(data["attempts"]) - losses),
        max_attempts=int(data["maxAttempts"]),
        last_error=data["lastError"],
        dedupe_key=data["dedupeKey"],
        lease_losses=losses,
        trace=data.get("trace") or None,
    )


class BullMqQueueDriver(BaseDriver):
    """BullMQ on Redis, read with a fetch that never blocks. Capabilities ``delay``,
    ``priority``, ``deadLetter`` and ``dedupe``. Dedupe uses BullMQ deduplication, which holds
    until the job completes or fails. This process keeps the lock token of each job it claimed."""

    def __init__(self, config: BullMqConfig | Mapping[str, Any]) -> None:
        super().__init__("bullmq", QUEUE_SPEC_VERSION, [DELAY, PRIORITY, DEAD_LETTER, DEDUPE])
        self.config = (
            config if isinstance(config, BullMqConfig) else BullMqConfig.model_validate(config)
        )
        self.clock: Clock = SystemClock()
        """The clock of run and retry times. BullMQ times its delayed set on this host clock."""
        self._sdk: _Sdk | None = None
        self._queues: dict[str, Any] = {}
        self._held: dict[str, _Held] = {}

    def _load(self) -> _Sdk:
        if self._sdk is None:
            bullmq = importlib.import_module("bullmq")
            redis = importlib.import_module("redis.asyncio")
            client = redis.from_url(self.config.url, decode_responses=True)
            self._sdk = _Sdk(bullmq.Queue, bullmq.Job, client)
        return self._sdk

    def _queue(self, kind: str) -> Any:
        found = self._queues.get(kind)
        if found is None:
            sdk = self._load()
            found = sdk.queue(kind, {"connection": sdk.client, "prefix": self.config.prefix})
            self._queues[kind] = found
        return found

    async def enqueue(
        self,
        kind: str,
        payload: dict[str, Any],
        *,
        tenant_id: str | None,
        run_at: datetime | None = None,
        priority: int = 0,
        dedupe_key: str | None = None,
        max_attempts: int = 5,
        id: str | None = None,
        affinity: str | None = None,
        notify: str | None = None,
    ) -> str:
        """Add a job. A caller ``id`` becomes the BullMQ job id. ``affinity`` and ``notify``
        fail with ``queue.capability``."""
        now = self.clock.now()
        check_enqueue(
            self, kind, payload, run_at=run_at, priority=priority, dedupe_key=dedupe_key,
            max_attempts=max_attempts, now=now, notify=notify,
        )
        if affinity is not None:
            raise _missing("affinity")
        job_id = check_job_id(id)
        due = run_at if run_at is not None and run_at > now else now
        data = {
            "payload": payload,
            "tenantId": tenant_id,
            "runAt": _iso(due),
            "priority": priority,
            "attempts": 0,
            "maxAttempts": max_attempts,
            "lastError": None,
            "dedupeKey": dedupe_key,
            "trace": trace_carrier(),
        }
        options: dict[str, Any] = {
            "jobId": job_id,
            "attempts": 1,
            "delay": round((due - now).total_seconds() * 1000),
            "priority": 32768 - priority,
            "removeOnComplete": True,
            "removeOnFail": True,
        }
        if dedupe_key is not None:
            options["deduplication"] = {"id": f"{kind}:{dedupe_key}"}
        added = await self._queue(kind).add(kind, data, options)
        return str(added.id)

    async def claim(
        self,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        limit: int,
        *,
        affinity: ClaimAffinity | None = None,
        routes: LaneRoutes | None = None,
    ) -> list[ClaimedJob]:
        """Take up to ``limit`` jobs, one fetch at a time. A claim with an affinity takes
        nothing: no ``bullmq`` job has one."""
        if affinity_list(affinity):
            return []
        out: list[ClaimedJob] = []
        for kind in kinds or [k for k in list(self._queues) if k != DEAD]:
            out += await self._claim_kind(kind, owner, lease_ms, limit - len(out), routes)
            if len(out) >= limit:
                break
        return out

    async def _claim_kind(
        self, kind: str, owner: str, lease_ms: int, want: int, routes: LaneRoutes | None
    ) -> list[ClaimedJob]:
        """A job that ``routes`` does not take goes back to wait and ends the claim of the kind.
        A job past its last attempt goes to dead with ``lease expired``, as in TS."""
        queue = self._queue(kind)
        out: list[ClaimedJob] = []
        while len(out) < want:
            token = f"{owner}:{uuid.uuid4()}"
            job = await self._fetch(queue, token, lease_ms)
            if job is None:
                break
            if routes is not None and not routes.takes(kind, job.data["payload"]):
                await job.moveToWait(token)
                break
            held = _Held(job, token, owner)
            attempts = int(job.data["attempts"]) + 1
            if attempts > int(job.data["maxAttempts"]):
                await self._bury(held, {**job.data, "lastError": "lease expired"})
                continue
            data = {**job.data, "attempts": attempts}
            await job.updateData(data)
            self._held[str(job.id)] = held
            out.append(_claimed(kind, job, data))
        return out

    async def _fetch(self, queue: Any, token: str, lease_ms: int) -> Any:
        """Move the next due job of ``queue`` to active with a lock of ``lease_ms``. None when
        no job is due. The BullMQ script also promotes the delayed jobs that are due."""
        found, job_id, _, _ = await queue.backend.moveToActive(token, {"lockDuration": lease_ms})
        if not found:
            return None
        return self._load().job.fromJSON(queue, found, job_id)

    def _holder(self, job_id: str, owner: str | None, action: str) -> _Held:
        held = self._held.get(job_id)
        if held is None or (owner is not None and held.owner != owner):
            raise state_error(job_id, action)
        return held

    def _take(self, job_id: str, owner: str | None, action: str) -> _Held:
        held = self._holder(job_id, owner, action)
        del self._held[job_id]
        return held

    async def complete(self, job_id: str, owner: str | None = None, result: Any = None) -> None:
        """Move the job to completed. BullMQ removes it, and ``result`` is not kept."""
        result_json(job_id, result)
        held = self._take(job_id, owner, "complete")
        try:
            await held.job.moveToCompleted(None, held.token, False)
        except TypeError as error:
            raise _lock_error(job_id, "complete") from error

    async def fail(
        self,
        job_id: str,
        error: str,
        retry_at: datetime | None = None,
        owner: str | None = None,
    ) -> None:
        held = self._take(job_id, owner, "fail")
        data = {**held.job.data, "lastError": error}
        if retry_at is None or int(data["attempts"]) >= int(data["maxAttempts"]):
            await self._bury(held, data)
            return
        try:
            await held.job.updateData({**data, "runAt": _iso(retry_at)})
            if retry_at <= self.clock.now():
                await held.job.moveToWait(held.token)
            else:
                await held.job.moveToDelayed(round(retry_at.timestamp() * 1000), held.token)
        except TypeError as cause:
            raise _lock_error(job_id, "fail") from cause

    async def _bury(self, held: _Held, data: Mapping[str, Any]) -> None:
        """Fail the BullMQ job, then add its dead copy, whose data adds ``kind`` and ``id``."""
        job_id = str(held.job.id)
        try:
            await held.job.moveToFailed(
                RuntimeError(data["lastError"] or "dead"), held.token, False
            )
        except TypeError as cause:
            raise _lock_error(job_id, "fail") from cause
        dead = {**data, "kind": held.job.name, "id": job_id}
        options = {"jobId": job_id, "removeOnComplete": True}
        await self._queue(DEAD).add(held.job.name, dead, options)

    async def heartbeat(self, job_id: str, lease_ms: int, owner: str | None = None) -> bool:
        """Extend the lock. Always False: ``bullmq`` has no cancel request."""
        held = self._holder(job_id, owner, "heartbeat")
        extended = await held.job.queue.backend.extendLock(job_id, held.token, lease_ms)
        if not extended:
            self._held.pop(job_id, None)
            raise _lock_error(job_id, "heartbeat")
        return False

    async def release(self, job_id: str, owner: str | None = None) -> None:
        """Give the attempt back and move the job to wait."""
        held = self._take(job_id, owner, "release")
        data = {**held.job.data, "attempts": max(0, int(held.job.data["attempts"]) - 1)}
        try:
            await held.job.updateData(data)
            await held.job.moveToWait(held.token)
        except TypeError as cause:
            raise _lock_error(job_id, "release") from cause

    async def sweep(
        self,
        policies: Mapping[str, LeaseLossPolicy] | None = None,
        on_lease_lost: LeaseLostHook | None = None,
    ) -> int:
        """Run the BullMQ stalled check on each queue that this driver opened, and return the
        count of jobs it moved back to wait. BullMQ moves every stalled job, so ``policies``
        changes nothing. A first check marks the active jobs; a check at least
        ``stalledIntervalMs`` later moves the marked jobs whose lock ended."""
        moved = 0
        for kind in [k for k in list(self._queues) if k != DEAD]:
            queue = self._queues[kind]
            interval = self.config.stalled_interval_ms
            ids = await queue.backend.moveStalledJobsToWait(MAX_STALLED, interval)
            moved += len(ids)
            owners = {str(i): self._held.pop(str(i), None) for i in ids}
            if on_lease_lost is not None:
                lost = [await self._lost(queue, kind, i, held) for i, held in owners.items()]
                await call_hook(on_lease_lost, [one for one in lost if one is not None])
        return moved

    async def _lost(
        self, queue: Any, kind: str, job_id: str, held: _Held | None
    ) -> LostLease | None:
        job = await self._load().job.fromId(queue, job_id)
        if job is None:
            return None
        owner = held.owner if held is not None else None
        data = job.data
        losses = int(job.stalledCounter)
        return LostLease(job_id, kind, data["payload"], data["tenantId"], "queued", losses, owner)

    async def dead_letters(self, limit: int) -> list[DeadJob]:
        jobs = await self._queue(DEAD).getJobs(
            ["waiting", "prioritized", "delayed"], 0, max(0, limit - 1), True
        )
        return [
            DeadJob(d["id"], d["kind"], d["payload"], d["tenantId"], d["attempts"], d["lastError"])
            for d in (j.data for j in jobs)
        ]

    async def close(self) -> None:
        """Forget the held jobs and the queues, and close the Redis client."""
        self._held.clear()
        self._queues.clear()
        sdk, self._sdk = self._sdk, None
        if sdk is not None:
            await sdk.client.aclose()

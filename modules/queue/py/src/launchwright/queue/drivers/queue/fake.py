"""An in-memory queue for tests. It keeps the state machine of contracts/jobs/states.json."""

from __future__ import annotations

import copy
import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from fnmatch import fnmatchcase
from typing import Any

from launchwright.db import current_tenant
from launchwright.kernel import BaseDriver, Clock, LaunchwrightError, SystemClock, trace_carrier

from ...services import controls
from ...services.controls import CancelOutcome, KindPause, check_pattern
from ...services.effect_page import MAX_PAGE_LIMIT, EffectPage, page_effects
from ...services.effects import Effect, check_fail_source, settled_event
from ...services.lanes import LaneRoutes
from .contract import (
    DEAD_LETTER,
    DEDUPE,
    DELAY,
    LIVE_STATES,
    MAX_RESULT_BYTES,
    NOTIFY,
    PRIORITY,
    QUEUE_SPEC_VERSION,
    TERMINAL_STATES,
    WAIT,
    ClaimAffinity,
    ClaimedJob,
    DeadJob,
    KindStats,
    LeaseLossPolicy,
    LeaseLostHook,
    LostLease,
    affinity_list,
    call_hook,
    check_affinity,
    check_enqueue,
    check_event,
    check_job_id,
    job_dedupe_key,
    policy_of,
    result_json,
    state_error,
)


@dataclass
class FakeJob:
    """One job of the fake driver, with the columns of contracts/jobs/table.json. A waiting job
    keeps its resume event in ``lease_owner`` and the end of its wait in ``lease_until``."""

    job: ClaimedJob
    state: str = "queued"
    lease_owner: str | None = None
    lease_until: datetime | None = None
    updated_at: datetime | None = None
    result: Any = None
    cancel_requested: bool = False
    paused_from: str | None = None
    notify: str | None = None


class FakeQueueDriver(BaseDriver):
    """In-memory jobs. ``jobs`` maps each id to its ``FakeJob``, for tests to read."""

    def __init__(
        self,
        clock: Clock | None = None,
        *,
        result_max_bytes: int = MAX_RESULT_BYTES,
        effect_page_max: int = MAX_PAGE_LIMIT,
    ) -> None:
        """``result_max_bytes`` and ``effect_page_max`` are the settings ``queue.resultMaxBytes``
        and ``queue.effects.pageMax``."""
        super().__init__(
            "fake", QUEUE_SPEC_VERSION, [DELAY, PRIORITY, DEAD_LETTER, DEDUPE, WAIT, NOTIFY]
        )
        self._clock: Clock = clock or SystemClock()
        self.result_max_bytes = result_max_bytes
        self.effect_page_max = effect_page_max
        self.jobs: dict[str, FakeJob] = {}
        #: The resume events that came while no job waited for them.
        self.early_events: set[str] = set()
        #: The effect ledger of these jobs.
        self.effects = FakeEffectStore(self)
        #: When set, each ``heartbeat`` raises it, as a database that is down does.
        self.heartbeat_error: Exception | None = None
        #: The kind pauses by pattern. The claim skips a kind that one of them matches.
        self.pauses: dict[str, KindPause] = {}

    @property
    def clock(self) -> Clock:
        """The clock of the leases."""
        return self._clock

    def job_table(self) -> None:
        """The fake driver keeps its jobs in memory, in no table."""
        return None

    def lanes(self) -> None:
        """The fake driver routes no wake by lane."""
        return None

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
        now = self._clock.now()
        check_enqueue(
            self,
            kind,
            payload,
            run_at=run_at,
            priority=priority,
            dedupe_key=dedupe_key,
            max_attempts=max_attempts,
            now=now,
            notify=notify,
        )
        job_id = check_job_id(id)
        check_affinity(affinity)
        taken = self.jobs.get(job_id)
        if taken is not None:
            if taken.job.kind != kind:
                raise LaunchwrightError(
                    "queue.enqueue.row",
                    "the enqueue statement returned no row: the caller job id belongs to a job"
                    " of another kind",
                )
            return job_id
        tenant = current_tenant() if tenant_id is None else tenant_id
        stored_key = None if dedupe_key is None else job_dedupe_key(tenant, dedupe_key)
        if stored_key is not None:
            for f in self.jobs.values():
                live = f.state in (*LIVE_STATES, "paused")
                if live and f.job.kind == kind and f.job.dedupe_key == stored_key:
                    return f.job.id
        self.jobs[job_id] = FakeJob(
            ClaimedJob(
                id=job_id,
                kind=kind,
                payload=copy.deepcopy(payload),
                tenant_id=tenant,
                priority=priority,
                run_at=run_at or now,
                attempts=0,
                max_attempts=max_attempts,
                last_error=None,
                dedupe_key=stored_key,
                affinity=affinity,
                trace=trace_carrier(),
            ),
            updated_at=now,
            notify=notify,
        )
        return job_id

    def _claimable(
        self,
        f: FakeJob,
        kinds: list[str],
        affinities: list[str],
        only_affinity: bool,
        routes: LaneRoutes | None,
    ) -> bool:
        """The claim filter of the ``postgres`` driver on one job."""
        j = f.job
        if f.state not in ("queued", "failed") or j.run_at > self._clock.now():
            return False
        if kinds and j.kind not in kinds:
            return False
        if any(fnmatchcase(j.kind, pattern) for pattern in self.pauses):
            return False
        left = only_affinity if j.affinity is None else j.affinity not in affinities
        if left:
            return False
        return routes is None or routes.takes(j.kind, j.payload)

    async def claim(
        self,
        kinds: list[str],
        owner: str,
        lease_ms: int,
        limit: int,
        *,
        affinity: ClaimAffinity | None = None,
        only_affinity: bool = False,
        routes: LaneRoutes | None = None,
    ) -> list[ClaimedJob]:
        now, affinities = self._clock.now(), affinity_list(affinity)
        due = sorted(
            (
                f
                for f in self.jobs.values()
                if self._claimable(f, kinds, affinities, only_affinity, routes)
            ),
            key=lambda f: (-f.job.priority, f.job.run_at),
        )[: max(0, limit)]
        out: list[ClaimedJob] = []
        for f in due:
            f.job = replace(f.job, attempts=f.job.attempts + 1)
            f.state, f.lease_owner = "running", owner
            f.lease_until, f.updated_at = now + timedelta(milliseconds=lease_ms), now
            out.append(replace(f.job, payload=copy.deepcopy(f.job.payload)))
        return out

    def _running(
        self, job_id: str, owner: str | None, action: str, *, live: bool = False
    ) -> FakeJob:
        """The running job under this lease. With ``live``, the lease must not have ended."""
        f = self.jobs.get(job_id)
        if f is None or f.state != "running" or (owner is not None and f.lease_owner != owner):
            raise state_error(job_id, action)
        if live and (f.lease_until is None or f.lease_until <= self._clock.now()):
            raise state_error(job_id, action)
        return f

    async def complete(
        self, job_id: str, owner: str | None = None, result: Any = None
    ) -> None:
        f = self._running(job_id, owner, "complete")
        text = result_json(job_id, result, max_bytes=self.result_max_bytes)
        f.result = None if text is None else json.loads(text)
        f.state, f.lease_owner, f.lease_until = "succeeded", None, None
        f.updated_at = self._clock.now()
        self._ended(f)

    async def save_state(self, job_id: str, data: Any, owner: str | None = None) -> None:
        """Save ``data`` as the ``state_data`` of a running job under a live lease."""
        f = self._running(job_id, owner, "save_state", live=True)
        text = result_json(job_id, data, what="state_data", max_bytes=self.result_max_bytes)
        f.job = replace(f.job, state_data=None if text is None else json.loads(text))
        f.updated_at = self._clock.now()

    async def fail(
        self,
        job_id: str,
        error: str,
        retry_at: datetime | None = None,
        owner: str | None = None,
    ) -> None:
        f = self._running(job_id, owner, "fail", live=True)
        retry = retry_at is not None and f.job.attempts < f.job.max_attempts
        f.job = replace(
            f.job, last_error=error, run_at=retry_at if retry_at and retry else f.job.run_at
        )
        f.state = "failed" if retry else "dead"
        if retry:
            f.job = replace(f.job, generation=f.job.generation + 1)
        f.lease_owner, f.lease_until, f.updated_at = None, None, self._clock.now()
        self._ended(f)

    async def heartbeat(self, job_id: str, lease_ms: int, owner: str | None = None) -> bool:
        if self.heartbeat_error is not None:
            raise self.heartbeat_error
        f = self._running(job_id, owner, "heartbeat")
        f.lease_until = self._clock.now() + timedelta(milliseconds=lease_ms)
        return f.cancel_requested

    async def stop_cancelled(self, job_id: str, owner: str | None = None) -> None:
        f = self._running(job_id, owner, "stop")
        if not f.cancel_requested:
            raise state_error(job_id, "stop")
        f.state, f.lease_owner, f.lease_until = "cancelled", None, None
        f.updated_at = self._clock.now()
        self._ended(f)

    async def release(self, job_id: str, owner: str | None = None) -> None:
        f = self._running(job_id, owner, "release")
        f.job = replace(f.job, attempts=f.job.attempts - 1)
        self._wake(f, f.job.run_at)

    async def suspend(
        self,
        job_id: str,
        event: str,
        until: datetime | None = None,
        owner: str | None = None,
    ) -> None:
        check_event(event)
        f = self._running(job_id, owner, "suspend")
        f.job = replace(f.job, attempts=f.job.attempts - 1)
        f.state, f.lease_owner, f.lease_until = "waiting", event, until
        f.updated_at = self._clock.now()
        if event in self.early_events:
            self.early_events.discard(event)
            self._wake(f, self._clock.now())

    async def resume(self, event: str, *, priority: int | None = None) -> int:
        return self._resume(check_event(event), priority)

    def _ended(self, f: FakeJob) -> None:
        """Resume the ``notify`` event of a job that moved to an end state."""
        if f.notify is not None and f.state in TERMINAL_STATES:
            self._resume(f.notify, None)

    def _resume(self, event: str, priority: int | None) -> int:
        now, n, held = self._clock.now(), 0, 0
        for f in self.jobs.values():
            if f.lease_owner != event or f.state not in ("waiting", "paused"):
                continue
            if priority is not None:
                f.job = replace(f.job, priority=priority)
            if f.state == "waiting":
                self._wake(f, now)
                n += 1
            elif f.paused_from == "waiting":
                f.paused_from, f.lease_owner, f.lease_until = "queued", None, None
                held += 1
        if n == 0 and held == 0:
            self.early_events.add(event)
        return n

    def _wake(self, f: FakeJob, now: datetime) -> None:
        f.job = replace(f.job, run_at=now, generation=f.job.generation + 1)
        f.state, f.lease_owner, f.lease_until, f.updated_at = "queued", None, None, now

    async def sweep(
        self,
        policies: Mapping[str, LeaseLossPolicy] | None = None,
        on_lease_lost: LeaseLostHook | None = None,
    ) -> int:
        now, n = self._clock.now(), 0
        lost: list[LostLease] = []
        for f in self.jobs.values():
            ended = f.lease_until is not None and f.lease_until < now
            if f.state == "paused" and f.paused_from == "waiting" and ended:
                f.paused_from, f.lease_owner, f.lease_until = "queued", None, None
            if f.state == "waiting" and ended:
                self._wake(f, now)
                n += 1
                continue
            if f.state != "running" or not ended:
                continue
            # With policies, a kind that they do not name belongs to another worker's sweep.
            if policies is not None and f.job.kind not in policies:
                continue
            owner = f.lease_owner
            self._lease_lost(f, policy_of(policies, f.job.kind), now)
            lost.append(_lost(f, owner))
            n += 1
        await call_hook(on_lease_lost, lost)
        return n

    def _lease_lost(self, f: FakeJob, policy: LeaseLossPolicy, now: datetime) -> None:
        """The sweep of one expired lease, as the postgres driver does it."""
        losses = f.job.lease_losses + 1
        effect = self.effects.lease_ended(f.job.id)
        spent = losses >= policy.max_losses
        dead = spent or (effect is None and policy.mode == "fail")
        error = f"lease lost {losses} times" if spent else "lease expired"
        attempts = f.job.attempts if dead else f.job.attempts - 1
        f.job = replace(f.job, lease_losses=losses, last_error=error, attempts=attempts)
        f.lease_until, f.updated_at = None, now
        if dead:
            f.state, f.lease_owner = "dead", None
            self._ended(f)
        elif effect is not None:
            f.state, f.lease_owner = "waiting", settled_event(effect)
        elif policy.mode == "hold":
            f.state, f.lease_owner = "waiting", f"job.held:{f.job.id}"
        else:
            self._wake(f, now)

    async def dead_letters(self, limit: int) -> list[DeadJob]:
        dead = sorted(
            (f for f in self.jobs.values() if f.state == "dead"),
            key=lambda f: f.updated_at or self._clock.now(),
        )
        return [
            DeadJob(
                id=f.job.id,
                kind=f.job.kind,
                payload=copy.deepcopy(f.job.payload),
                tenant_id=f.job.tenant_id,
                attempts=f.job.attempts,
                last_error=f.job.last_error,
            )
            for f in dead[:limit]
        ]

    def _job(self, job_id: str, action: str, states: tuple[str, ...], why: str) -> FakeJob:
        f = self.jobs.get(job_id)
        if f is None or f.state not in states:
            raise controls.state_error(job_id, action, why)
        return f

    async def cancel(self, job_id: str) -> CancelOutcome:
        """``cancel`` of the ``postgres`` driver."""
        live = ("queued", "running", "failed", "waiting", "paused")
        f = self._job(job_id, "cancel", live, "it is in a terminal state")
        f.updated_at = self._clock.now()
        if f.state == "running":
            f.cancel_requested = True
            return "requested"
        f.state, f.paused_from, f.lease_owner, f.lease_until = "cancelled", None, None, None
        self._ended(f)
        return "cancelled"

    async def pause(self, job_id: str) -> None:
        """``pause`` of the ``postgres`` driver."""
        why = "it is not queued, failed or waiting"
        f = self._job(job_id, "pause", ("queued", "failed", "waiting"), why)
        f.paused_from, f.state, f.updated_at = f.state, "paused", self._clock.now()

    async def unpause(self, job_id: str) -> None:
        """``unpause`` of the ``postgres`` driver."""
        f = self._job(job_id, "resume", ("paused",), "it is not paused")
        back, now = f.paused_from or "queued", self._clock.now()
        f.paused_from, f.updated_at = None, now
        if back == "waiting":
            f.state = "waiting"
            return
        f.job = replace(
            f.job,
            run_at=now if back == "queued" else f.job.run_at,
            generation=f.job.generation + 1,
        )
        f.state, f.lease_owner, f.lease_until = back, None, None

    async def replay(self, job_id: str) -> None:
        """``replay`` of the ``postgres`` driver."""
        f = self._job(job_id, "replay", ("dead",), "it is not dead")
        f.job = replace(f.job, attempts=0, lease_losses=0, last_error=None)
        self._wake(f, self._clock.now())

    async def pause_kind(self, pattern: str, actor_id: str, reason: str) -> None:
        """``pause_kind`` of the ``postgres`` driver."""
        old = self.pauses.get(check_pattern(pattern))
        at = self._clock.now() if old is None else old.created_at
        self.pauses[pattern] = KindPause(pattern, actor_id, reason, at)

    async def unpause_kind(self, pattern: str) -> bool:
        """``unpause_kind`` of the ``postgres`` driver."""
        return self.pauses.pop(pattern, None) is not None

    async def kind_pauses(self) -> list[KindPause]:
        """The kind pauses, oldest first."""
        return sorted(self.pauses.values(), key=lambda p: p.created_at)

    async def stats(self) -> list[KindStats]:
        """The queue gauges per kind, as the ``postgres`` driver counts them."""
        now = self._clock.now()
        found: dict[str, KindStats] = {}
        for f in self.jobs.values():
            ready = f.state in ("queued", "failed") and f.job.run_at <= now
            if not ready and f.state != "dead":
                continue
            s = found.get(f.job.kind) or KindStats(f.job.kind, 0, 0.0, 0)
            age = (now - f.job.run_at).total_seconds() if ready else 0.0
            found[f.job.kind] = KindStats(
                s.kind,
                s.depth + int(ready),
                max(s.oldest_age_seconds, age),
                s.dead + int(f.state == "dead"),
            )
        return [found[kind] for kind in sorted(found)]

    async def prune(self, before: datetime, chunk: int | None = None) -> int:
        """Delete the ``succeeded``, ``dead`` and ``cancelled`` jobs last changed before
        ``before``, as the postgres driver does. Return the count."""
        old = [
            job_id
            for job_id, f in self.jobs.items()
            if f.state in TERMINAL_STATES and f.updated_at is not None and f.updated_at < before
        ]
        for job_id in old:
            del self.jobs[job_id]
        return len(old)


def _lost(f: FakeJob, owner: str | None) -> LostLease:
    j = f.job
    payload = copy.deepcopy(j.payload)
    return LostLease(j.id, j.kind, payload, j.tenant_id, f.state, j.lease_losses, owner)


class FakeEffectStore:
    """The effect ledger of a ``FakeQueueDriver`` in memory. ``rows`` maps each id to its row."""

    def __init__(self, driver: FakeQueueDriver) -> None:
        self._driver = driver
        self.rows: dict[str, Effect] = {}

    def _now(self) -> datetime:
        return self._driver.clock.now()

    async def get(self, name: str, key: str) -> Effect | None:
        return next((row for row in self.rows.values() if (row.name, row.key) == (name, key)), None)

    async def row(self, effect_id: str) -> Effect | None:
        """The row of one effect."""
        return self.rows.get(effect_id)

    async def lease_held(self, job_id: str, owner: str) -> bool:
        f = self._driver.jobs.get(job_id)
        if f is None or f.state != "running" or f.lease_owner != owner:
            return False
        return f.lease_until is not None and f.lease_until > self._now()

    async def submit(
        self,
        effect_id: str,
        job_id: str,
        owner: str,
        name: str,
        key: str,
        policy: str,
        payload: dict[str, Any],
        allowed: Sequence[str],
    ) -> Effect | None:
        if not await self.lease_held(job_id, owner):
            return None
        found = await self.get(name, key)
        if found is not None and found.state not in allowed:
            return None
        now = self._now()
        base = found or Effect(
            effect_id, job_id, name, key, "reserved", policy, {}, None, None, 0, 0, None, None, now
        )
        row = replace(
            base,
            job_id=job_id,
            state="submitted",
            policy=policy,
            payload=copy.deepcopy(payload),
            calls=base.calls + 1,
            holder=owner,
            submitted_at=now,
            settled_at=None,
            next_check_at=None,
        )
        self.rows[row.id] = row
        return row

    def _move(self, effect_id: str, sources: tuple[str, ...], **changes: Any) -> bool:
        row = self.rows.get(effect_id)
        if row is None or row.state not in sources:
            return False
        self.rows[effect_id] = replace(row, **changes)
        return True

    async def confirm(self, effect_id: str, result: str) -> bool:
        return self._move(
            effect_id,
            ("submitted", "uncertain"),
            state="confirmed",
            result=json.loads(result),
            settled_at=self._now(),
            next_check_at=None,
        )

    async def fail(self, effect_id: str, error: str, *, source: str = "submitted") -> bool:
        check_fail_source(source)
        return self._move(
            effect_id,
            (source,),
            state="failed",
            last_error=error,
            settled_at=self._now(),
            next_check_at=None,
        )

    async def uncertain(self, effect_id: str, error: str) -> bool:
        return self._uncertain(effect_id, error)

    def _uncertain(self, effect_id: str, error: str) -> bool:
        row = self.rows.get(effect_id)
        check = self._now() if row is not None and row.policy == "reconcile" else None
        return self._move(
            effect_id, ("submitted",), state="uncertain", last_error=error, next_check_at=check
        )

    def _due_by(self, at: datetime, match: Callable[[str], bool], limit: int) -> list[Effect]:
        """The ``uncertain`` effects of policy ``reconcile`` with a check due at ``at`` or
        before, the oldest first."""
        due = [
            row
            for row in self.rows.values()
            if row.state == "uncertain"
            and row.policy == "reconcile"
            and row.next_check_at is not None
            and row.next_check_at <= at
            and match(row.name)
        ]
        return sorted(due, key=lambda row: row.next_check_at or at)[:limit]

    async def due(self, limit: int, names: Sequence[str], lease_ms: int) -> list[Effect]:
        now = self._now()
        claimed = self._due_by(now, lambda name: name in names, limit)
        until = now + timedelta(milliseconds=lease_ms)
        for row in claimed:
            self.rows[row.id] = replace(row, next_check_at=until)
        return [self.rows[row.id] for row in claimed]

    async def orphans(self, names: Sequence[str], before: datetime, limit: int) -> list[Effect]:
        found = self._due_by(before - timedelta(microseconds=1), lambda n: n not in names, limit)
        for row in found:
            self.rows[row.id] = replace(row, next_check_at=None, checks=row.checks + 1)
        return [self.rows[row.id] for row in found]

    async def escalated(self, limit: int) -> list[Effect]:
        found = [
            row
            for row in self.rows.values()
            if row.state == "uncertain" and row.next_check_at is None and row.policy != "idempotent"
        ]
        return found[:limit]

    async def page(
        self,
        *,
        state: str | None = None,
        name: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> EffectPage:
        """The ``page`` of ``PostgresEffectStore`` over ``rows``."""
        return page_effects(
            self.rows.values(),
            state=state,
            name=name,
            limit=limit,
            offset=offset,
            max_limit=self._driver.effect_page_max,
        )

    async def checked(self, effect_id: str, next_check_at: datetime | None) -> bool:
        row = self.rows.get(effect_id)
        checks = 0 if row is None else row.checks + 1
        return self._move(effect_id, ("uncertain",), checks=checks, next_check_at=next_check_at)

    async def prune(self, before: datetime, chunk: int | None = None) -> int:
        old = [
            row.id
            for row in self.rows.values()
            if row.state in ("confirmed", "failed")
            and row.settled_at is not None
            and row.settled_at < before
            and not self._live(row.job_id)
        ]
        for effect_id in old:
            del self.rows[effect_id]
        return len(old)

    def _live(self, job_id: str | None) -> bool:
        f = None if job_id is None else self._driver.jobs.get(job_id)
        return f is not None and f.state not in TERMINAL_STATES

    def lease_ended(self, job_id: str) -> str | None:
        """Move each ``submitted`` effect of a job whose lease ended to ``uncertain``. Return the
        smallest id of them that the job waits for, or None. An ``idempotent``
        effect holds no job: the job calls again with the same key."""
        waits: list[str] = []
        for row in list(self.rows.values()):
            if row.job_id == job_id and row.state == "submitted":
                self._uncertain(row.id, "lease expired")
                if row.policy != "idempotent":
                    waits.append(row.id)
        return min(waits, default=None)

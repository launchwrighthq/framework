"""The queue driver interface. The TS twin is ``drivers/queue/contract.mts``.

The job states and transitions are those of ``contracts/jobs/states.json``.
"""

from __future__ import annotations

import inspect
import json
import re
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING, Any, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError
from launchwright.kernel import uuid7 as uuid7

if TYPE_CHECKING:
    from ...services.effect_store import EffectStore
    from ...services.lanes import LaneRoutes

QUEUE_SPEC_VERSION = "1"
"""The version of the QueueDriver interface. A breaking change bumps it."""

DELAY = "delay"
"""Capability: a job can wait until ``run_at``."""

PRIORITY = "priority"
"""Capability: a higher ``priority`` runs first."""

DEAD_LETTER = "deadLetter"
"""Capability: a dead job stays in a dead-letter set that ``dead_letters()`` lists."""

DEDUPE = "dedupe"
"""Capability: an enqueue with the dedupe key of a live job of the same kind returns that job."""

EXACTLY_ONCE_WINDOW = "exactlyOnceWindow"
"""Capability: the broker drops a second message with the same dedupe key in a time window."""

WAIT = "wait"
"""Capability: a running job can give up its lease and wait for a resume event (``suspend``)."""

NOTIFY = "notify"
"""Capability: ``enqueue`` takes a ``notify`` event, which the end of the job resumes in the
transaction of the end."""

LIVE_STATES = ("queued", "running", "failed", "waiting")
TERMINAL_STATES = ("succeeded", "dead", "cancelled")

_KIND = re.compile(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")


@dataclass(frozen=True)
class ClaimedJob:
    """A job that a worker holds the lease of."""

    id: str
    kind: str
    payload: dict[str, Any]
    tenant_id: str | None
    priority: int
    run_at: datetime
    attempts: int
    """The number of claims so far, this claim included."""
    max_attempts: int
    last_error: str | None
    dedupe_key: str | None
    lease_losses: int = 0
    """The number of lease losses so far. A lease loss gives its attempt back."""
    generation: int = 0
    """Grows by 1 each time the job becomes claimable. A wake message carries it."""
    state_data: Any = None
    """The handler state that an earlier run saved with ``ctx.save_state``, or None."""
    affinity: str | None = None
    """Only a worker with this affinity claims the job. None: any worker."""
    trace: Mapping[str, str] | None = None
    """The trace of the producer (``traceparent`` and ``request_id``), which the worker
    continues. None: the run starts a new trace."""


@dataclass(frozen=True)
class LostLease:
    """A job whose lease the sweep ended, after the change. ``state`` is the new
    state, and ``owner`` is the worker that held the lease."""

    id: str
    kind: str
    payload: dict[str, Any]
    tenant_id: str | None
    state: str
    lease_losses: int
    owner: str | None


type ClaimAffinity = str | Sequence[str]
"""The affinities of one claim. A ``str`` is one value. An empty list claims only the jobs with
no affinity, as None does."""

type LeaseLostHook = Callable[[LostLease], Any]
"""Called by the sweep once per lost lease, after the change commits. A ``def`` or an
``async def``."""


LEASE_LOSS_MODES = ("retry", "hold", "fail")


@dataclass(frozen=True)
class LeaseLossPolicy:
    """What a sweep does with a job of one kind whose lease ended.

    ``mode`` ``retry`` makes the job due again, ``hold`` makes it wait on ``job.held:<id>``, and
    ``fail`` moves it to ``dead``. Each mode gives the attempt back and adds 1 to
    ``lease_losses``. The job goes to ``dead`` when ``lease_losses`` reaches ``max_losses``.
    """

    mode: str = "retry"
    max_losses: int = 3

    def __post_init__(self) -> None:
        if self.mode not in LEASE_LOSS_MODES or self.max_losses < 1:
            raise LaunchwrightError(
                "queue.job.invalid",
                f"lease loss policy {self.mode!r} with {self.max_losses} losses is invalid; use"
                " retry, hold or fail with 1 loss or more",
                context={"mode": self.mode},
            )


DEFAULT_LEASE_LOSS = LeaseLossPolicy()

#: The most bytes of the JSON result of a handler.
MAX_RESULT_BYTES = 64 * 1024


@dataclass(frozen=True)
class JobTable:
    """The Postgres job rows of a driver: the database URL and the physical table names."""

    url: str
    table: str
    inbound_table: str
    effects_table: str
    pauses_table: str


@dataclass(frozen=True)
class Wake:
    """A wake message: the job that became claimable, and its generation."""

    kind: str
    id: str
    generation: int
    payload: Mapping[str, Any] | None = field(default=None, compare=False)
    """The job payload, when the writer has it. A lane with a payload rule reads it."""


type WakeHook = Callable[[Wake], Any]
"""Sends a wake message. A writer runner calls it after the commit of the caller."""


@dataclass(frozen=True)
class WakeMessage:
    """A wake message as a worker reads it."""

    id: str
    generation: int
    kind: str | None = None
    """The job kind. A producer of an older release writes none."""

    def left_out(self, kinds: list[str]) -> bool:
        """True when the message names a kind that is not in ``kinds``."""
        return self.kind is not None and self.kind not in kinds


class SentWakes:
    """The wakes of other kinds that one wait sent back to their lanes.

    A lane can hold many of them, so the wait reads on without a sleep until one comes around
    again. Then it saw them all, and it sleeps."""

    def __init__(self) -> None:
        self._keys: set[str] = set()

    def came_around(self, wake: str) -> bool:
        """True when ``wake``, a job id with its generation, came around. A new round then
        starts at it."""
        again = wake in self._keys
        if again:
            self._keys.clear()
        self._keys.add(wake)
        return again


def wake_body(wake: Wake) -> dict[str, Any]:
    """The JSON of the wake message of ``wake``, the same as in TS."""
    return {"id": wake.id, "generation": wake.generation, "kind": wake.kind}


def wake_message(message: Any, code: str) -> WakeMessage:
    """The wake message in parsed JSON. Raise ``code`` for another shape."""
    try:
        job_id, generation = message["id"], message["generation"]
    except (TypeError, KeyError) as error:
        raise LaunchwrightError(code, "a wake message is not {id, generation} JSON") from error
    if not isinstance(job_id, str) or not isinstance(generation, int):
        raise LaunchwrightError(code, "a wake message is not {id, generation} JSON")
    kind = message.get("kind")
    return WakeMessage(job_id, generation, kind if isinstance(kind, str) else None)


@dataclass(frozen=True)
class KindStats:
    """The queue gauges of one job kind (the ``queue.*`` series of the monitoring catalogue)."""

    kind: str
    depth: int
    """Ready jobs: ``queued`` or ``failed`` with ``run_at`` at or before now."""
    oldest_age_seconds: float
    """Seconds since the ``run_at`` of the oldest ready job. 0 without a ready job."""
    dead: int


@dataclass(frozen=True)
class DeadJob:
    """A job in the dead-letter set."""

    id: str
    kind: str
    payload: dict[str, Any]
    tenant_id: str | None
    attempts: int
    last_error: str | None


@runtime_checkable
class QueueDriver(Driver, Protocol):
    """A queue driver. TS names: ``enqueue``, ``claim``, ``complete``, ``fail``, ``heartbeat``.

    ``complete``, ``fail`` and ``heartbeat`` raise ``LaunchwrightError("queue.job.state")`` when
    the job is not running under this lease. With ``owner``, the lease must belong to that worker.
    ``fail`` also raises it when the lease has ended, so a lease loss spends no attempt.
    """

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
        """Add a job and return its id. ``id`` is a caller job id (a UUID): a second enqueue
        with the id of a job of the same kind returns that job. ``affinity`` limits the claim
        to a worker of that affinity. ``notify`` is a wait event that the job resumes when it
        moves to ``succeeded``, ``dead`` or ``cancelled``; it needs ``NOTIFY``. A None
        ``tenant_id`` takes the ambient tenant, and without one the job is a system job."""
        ...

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
        """Take up to ``limit`` due jobs of ``kinds`` (every kind when empty) with a lease. A
        job with an affinity goes only to a claim whose ``affinity`` holds it. With
        ``only_affinity``, the claim leaves the jobs with no affinity. ``routes`` keeps the jobs
        of the worker's lanes when a lane matches a payload field."""
        ...

    async def complete(
        self, job_id: str, owner: str | None = None, result: Any = None
    ) -> None:
        """Move a running job to ``succeeded`` and keep ``result``, a JSON value of 64 KB at
        most. Raise ``queue.job.result`` for a larger value."""
        ...

    async def fail(
        self,
        job_id: str,
        error: str,
        retry_at: datetime | None = None,
        owner: str | None = None,
    ) -> None:
        """Move a running job to ``failed`` (with ``retry_at`` and an attempt left) or ``dead``."""
        ...

    async def heartbeat(self, job_id: str, lease_ms: int, owner: str | None = None) -> bool:
        """Move the end of the lease to now plus ``lease_ms``. Return True when an operator
        asked to cancel the job (``cancel_requested_at`` is set)."""
        ...

    async def release(self, job_id: str, owner: str | None = None) -> None:
        """Give back a running job that did not start (the ``drain`` transition): the job goes
        back to ``queued`` and the attempt does not count."""
        ...

    async def sweep(
        self,
        policies: Mapping[str, LeaseLossPolicy] | None = None,
        on_lease_lost: LeaseLostHook | None = None,
    ) -> int:
        """End each expired lease with the policy of the job kind in ``policies``.
        With ``policies``, only the kinds that it names; with None, every kind by
        ``DEFAULT_LEASE_LOSS``. Call ``on_lease_lost`` once per lost lease after the change.
        Return the count of jobs it changed."""
        ...

    async def dead_letters(self, limit: int) -> list[DeadJob]:
        """List the dead-letter set, oldest first."""
        ...


@runtime_checkable
class WaitingQueueDriver(QueueDriver, Protocol):
    """A driver with the capability ``wait``.

    ``suspend`` moves a running job to ``waiting``: the lease ends, the attempt does not count,
    and the job waits for ``event``. ``resume(event)`` moves every job that waits for the event
    to ``queued``. ``sweep`` also moves a job whose wait ended at ``until`` to ``queued``.

    A ``resume`` that finds no waiting job records the event. The next ``suspend`` with that
    event takes the record and makes the job due at once, so a resume that comes before the
    suspend is never lost.
    """

    async def suspend(
        self,
        job_id: str,
        event: str,
        until: datetime | None = None,
        owner: str | None = None,
    ) -> None:
        """Raise ``queue.job.state`` when the job is not running under this lease."""
        ...

    async def resume(self, event: str, *, priority: int | None = None) -> int:
        """Make the jobs that wait for ``event`` due now, with ``priority`` when given. Return
        their count."""
        ...


@runtime_checkable
class CancellingQueueDriver(QueueDriver, Protocol):
    """A driver with the ``running`` to ``cancelled`` transition of contracts/jobs/states.json."""

    async def stop_cancelled(self, job_id: str, owner: str | None = None) -> None:
        """Move a running job whose cancel request the worker saw to ``cancelled``. Raise
        ``queue.job.state`` when the job is not running under this lease with a cancel request."""
        ...


@runtime_checkable
class StatefulQueueDriver(QueueDriver, Protocol):
    """A driver with the column ``state_data``: a run saves handler state for the next run."""

    async def save_state(self, job_id: str, data: Any, owner: str | None = None) -> None:
        """Save ``data`` (JSON, 64 KB at most) on a running job under this lease. Raise
        ``queue.job.state`` when the job is not running under this lease."""
        ...


@runtime_checkable
class PruningDriver(Protocol):
    """A queue driver that deletes its ended jobs. ``queue.retention`` calls it. TS: the optional
    member ``prune`` of ``QueueDriver``."""

    async def prune(self, before: datetime, chunk: int = ...) -> int:
        """Delete the ``succeeded``, ``dead`` and ``cancelled`` jobs last changed before
        ``before``, at most ``chunk`` rows per statement. Return the count."""
        ...


@runtime_checkable
class InboundPruningDriver(Protocol):
    """A queue driver that keeps the inbound ids of its queue. ``queue.retention`` prunes them."""

    async def prune_inbound(self, before: datetime, chunk: int = ...) -> int:
        """Delete the inbound ids received before ``before``, at most ``chunk`` rows per
        statement. Return the count."""
        ...


@runtime_checkable
class LedgerDriver(Protocol):
    """A queue driver with an effect ledger. TS: the optional member ``effects``."""

    @property
    def effects(self) -> EffectStore:
        """The ledger rows of the queue of the driver."""
        ...


async def call_hook(hook: LeaseLostHook | None, lost: list[LostLease]) -> None:
    """Call ``hook`` once per lost lease. The hook may be a ``def`` or an ``async def``."""
    if hook is None:
        return
    for job in lost:
        outcome = hook(job)
        if inspect.isawaitable(outcome):
            await outcome


def check_event(event: str) -> str:
    """Raise ``queue.wait.event`` for an empty event or one longer than 200 characters."""
    if not event or len(event) > 200:
        raise LaunchwrightError(
            "queue.wait.event",
            "a resume event must be 1 to 200 characters",
            context={"length": len(event)},
        )
    return event


def is_job_kind(kind: str) -> bool:
    """True for a dotted snake case kind with at least two parts, for example ``mail.send``."""
    return _KIND.match(kind) is not None


def error_text(error: BaseException) -> str:
    """The error text for ``last_error``: the class and the message, at most 2000 characters."""
    text = f"{type(error).__name__}: {error}"
    return text if len(text) <= 2000 else text[:1997] + "..."


def result_json(
    job_id: str, result: Any, *, what: str = "result", max_bytes: int = MAX_RESULT_BYTES
) -> str | None:
    """The JSON text of a handler result, or None. Raise ``queue.job.result`` above
    ``max_bytes`` (settings ``queue.resultMaxBytes``). ``what="state_data"`` checks saved
    handler state and raises ``queue.job.state_data``."""
    if result is None:
        return None
    code = f"queue.job.{what}"
    try:
        text = json.dumps(result, separators=(",", ":"))
    except (TypeError, ValueError) as error:
        raise LaunchwrightError(
            code, f"the {what} of job {job_id} is not a JSON value", context={"id": job_id}
        ) from error
    if len(text.encode()) > max_bytes:
        raise LaunchwrightError(
            code,
            f"the {what} of job {job_id} is larger than {max_bytes} bytes",
            context={"id": job_id},
        )
    return text


def check_job_id(job_id: str | None) -> str:
    """A caller job id as UUID text, or a new UUID v7 for None. Raise ``queue.enqueue.invalid``
    for an id that is not a UUID."""
    if job_id is None:
        return uuid7()
    try:
        return str(uuid.UUID(job_id))
    except (TypeError, ValueError, AttributeError) as error:
        raise LaunchwrightError(
            "queue.enqueue.invalid", f"job id {job_id!r} is not a UUID", context={"id": job_id}
        ) from error


def affinity_list(affinity: ClaimAffinity | None) -> list[str]:
    """The affinities of one claim as a list: None gives no value, a ``str`` one value. A job
    with an affinity goes only to a claim whose list holds it."""
    if affinity is None:
        return []
    if isinstance(affinity, str):
        return [affinity]
    return list(affinity)


def check_affinity(affinity: str | None) -> str | None:
    """Raise ``queue.enqueue.invalid`` for an affinity that is empty or longer than 200."""
    if affinity is not None and not 0 < len(affinity) <= 200:
        raise LaunchwrightError(
            "queue.enqueue.invalid",
            "a job affinity must be 1 to 200 characters",
            context={"length": len(affinity)},
        )
    return affinity


def policy_of(policies: Mapping[str, LeaseLossPolicy] | None, kind: str) -> LeaseLossPolicy:
    """The lease loss policy of ``kind``."""
    return (policies or {}).get(kind, DEFAULT_LEASE_LOSS)


def state_error(job_id: str, action: str) -> LaunchwrightError:
    """The error for a change of a job that is not running under this lease."""
    return LaunchwrightError(
        "queue.job.state",
        f"cannot {action} job {job_id}: it is not running under this lease; "
        "it was cancelled, or its lease ended",
        context={"id": job_id, "action": action},
    )


def job_dedupe_key(tenant_id: str | None, key: str) -> str:
    """The dedupe key that a driver stores for ``key``: ``tenant:<tenant id>:<key>`` for the job
    of a tenant, so two tenants never share a job, and ``key`` for a system job. Each driver calls
    it in ``enqueue``. TS ``jobDedupeKey`` gives the same text."""
    return key if tenant_id is None else f"tenant:{str(tenant_id).lower()}:{key}"


def check_enqueue(
    driver: Driver,
    kind: str,
    payload: Any,
    *,
    run_at: datetime | None,
    priority: int,
    dedupe_key: str | None,
    max_attempts: int,
    now: datetime | None,
    notify: str | None = None,
) -> None:
    """Check one enqueue against contracts/jobs/table.json and the driver capabilities. With no
    ``now``, a driver must support ``delay``, so the run time needs no check."""

    def invalid(message: str) -> LaunchwrightError:
        return LaunchwrightError("queue.enqueue.invalid", message, context={"kind": kind})

    def missing(capability: str) -> LaunchwrightError:
        return LaunchwrightError(
            "queue.capability",
            f"queue driver '{driver.name}' lacks the capability '{capability}'",
            context={"driver": driver.name, "capability": capability},
        )

    if not is_job_kind(kind):
        raise invalid(f"job kind '{kind}' is invalid; use dotted snake case, for example mail.send")
    if not isinstance(priority, int) or not -32768 <= priority <= 32767:
        raise invalid(f"priority {priority!r} is not an integer from -32768 to 32767")
    if priority != 0 and not driver.supports(PRIORITY):
        raise missing(PRIORITY)
    if not isinstance(max_attempts, int) or max_attempts < 1:
        raise invalid(f"max_attempts {max_attempts!r} is not an integer of 1 or more")
    if not isinstance(payload, dict):
        raise invalid(f"the payload of job kind '{kind}' must be a JSON object")
    if dedupe_key is not None and not (
        driver.supports(DEDUPE) or driver.supports(EXACTLY_ONCE_WINDOW)
    ):
        raise missing(DEDUPE)
    if not driver.supports(DELAY) and (now is None or (run_at is not None and run_at > now)):
        raise missing(DELAY)
    if notify is not None:
        check_notify(driver, kind, notify)


def check_notify(driver: Driver, kind: str, notify: str) -> None:
    """Raise ``queue.capability`` when the driver lacks ``NOTIFY``, and ``queue.event.invalid``
    for an event that is not 1 to 200 characters."""
    if not driver.supports(NOTIFY):
        raise LaunchwrightError(
            "queue.capability",
            f"queue driver '{driver.name}' lacks the capability '{NOTIFY}'",
            context={"driver": driver.name, "capability": NOTIFY},
        )
    try:
        check_event(notify)
    except LaunchwrightError as error:
        raise LaunchwrightError(
            "queue.event.invalid",
            f"the notify event of job kind '{kind}' must be 1 to 200 characters",
            context={"kind": kind},
        ) from error

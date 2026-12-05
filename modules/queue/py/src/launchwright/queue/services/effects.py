"""The effect ledger types: effect rows, options, quota holds and reconcile answers.

The states and transitions are those of ``contracts/jobs/effects.json``. A handler wraps each
external call in ``ctx.effect(name, key, call)``, so a confirmed call never runs again.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, Protocol

from launchwright.kernel import LaunchwrightError

EFFECT_STATES = ("reserved", "submitted", "confirmed", "failed", "uncertain")
POLICIES = ("reconcile", "idempotent", "manual")
#: The most bytes of the JSON result of an effect call.
MAX_EFFECT_RESULT_BYTES = 64 * 1024
#: The states that a move to ``failed`` may leave: the worker leaves ``submitted``, and the
#: reconciler and an operator leave ``uncertain``.
FAIL_SOURCES = ("submitted", "uncertain")

type Policy = Literal["reconcile", "idempotent", "manual"]
type Verdict = Literal["refused", "unclear"]
type Classify = Callable[[BaseException], Verdict]


def settled_event(effect_id: str) -> str:
    """The resume event of a job that waits for effect ``effect_id``."""
    return f"effect.settled:{effect_id}"


@dataclass(frozen=True)
class Effect:
    """One row of ``queue_effects``. ``job_id`` is None for an effect of an outbox listener and
    for an intent that a producer reserved with no job."""

    id: str
    job_id: str | None
    name: str
    key: str
    state: str
    policy: str
    payload: dict[str, Any]
    result: Any
    last_error: str | None
    calls: int
    checks: int
    next_check_at: datetime | None
    holder: str | None
    created_at: datetime | None = None
    submitted_at: datetime | None = None
    settled_at: datetime | None = None


def effect_of(row: dict[str, Any]) -> Effect:
    """An ``Effect`` from a table row."""
    job_id = row["job_id"]
    return Effect(
        id=str(row["id"]),
        job_id=None if job_id is None else str(job_id),
        name=row["name"],
        key=row["key"],
        state=row["state"],
        policy=row["policy"],
        payload=dict(row["payload"] or {}),
        result=row["result"],
        last_error=row["last_error"],
        calls=row["calls"],
        checks=row["checks"],
        next_check_at=row["next_check_at"],
        holder=row["holder"],
        created_at=row.get("created_at"),
        submitted_at=row.get("submitted_at"),
        settled_at=row.get("settled_at"),
    )


def check_fail_source(source: str) -> str:
    """Raise ``queue.effect.source`` for a move to ``failed`` from a state that
    contracts/jobs/effects.json does not allow."""
    if source not in FAIL_SOURCES:
        raise LaunchwrightError(
            "queue.effect.source",
            f"an effect cannot move from {source!r} to 'failed'",
            context={"source": source},
        )
    return source


def status_of(error: BaseException) -> int | None:
    """The HTTP status of an error: ``status_code`` or ``status``, or ``response.status_code``."""
    for owner in (error, getattr(error, "response", None)):
        for name in ("status_code", "status"):
            value = getattr(owner, name, None)
            if isinstance(value, int):
                return value
    return None


def default_classify(error: BaseException) -> Verdict:
    """HTTP 400 to 499 except 408 is ``refused``. Every other error is ``unclear``."""
    status = status_of(error)
    if status is not None and 400 <= status <= 499 and status != 408:
        return "refused"
    return "unclear"


@dataclass(frozen=True)
class QuotaItem:
    """One quota hold of an effect: ``cost`` in the window of ``subject``."""

    policy: str
    subject: str
    cost: int = 1
    tz: str | None = None
    extra: Mapping[str, Any] = field(default_factory=dict)
    """Other keys of the quota input, for example ``vars`` and ``parent_subjects``."""

    @classmethod
    def of(cls, value: QuotaItem | Mapping[str, Any]) -> QuotaItem:
        """An item from a mapping such as ``{"policy": ..., "subject": ...}``."""
        if isinstance(value, QuotaItem):
            return value
        known = ("policy", "subject", "cost", "tz")
        extra = {k: v for k, v in value.items() if k not in known}
        policy, subject = str(value["policy"]), str(value["subject"])
        return cls(policy, subject, value.get("cost", 1), value.get("tz"), extra)

    def as_input(self) -> dict[str, Any]:
        """The mapping that ``ratelimit`` reads as a quota input. No ``tz`` means UTC there."""
        found: dict[str, Any] = {**self.extra, "policy": self.policy, "subject": self.subject}
        found["cost"] = self.cost
        if self.tz is not None:
            found["tz"] = self.tz
        return found


@dataclass(frozen=True)
class QuotaRefused:
    """A reserve over the limit. The next window starts in ``retry_after_ms``."""

    retry_after_ms: int
    refused: bool = True


@dataclass(frozen=True)
class QuotaHold:
    """A held reserve."""

    id: str
    refused: bool = False


class EffectQuota(Protocol):
    """The quota hook. ``ratelimit.quota_holder(...)`` returns one.

    ``reserve`` gets the items as mappings and the effect id as ``owner``, so the quota sweep keeps
    a hold whose effect is ``submitted`` or ``uncertain``. Its answer has ``refused``: True with
    ``retry_after_ms``, else False with ``id``. Each method may be sync or async.
    """

    def reserve(self, items: Sequence[Mapping[str, Any]], owner: str) -> Any: ...

    def commit(self, id: str) -> Any: ...

    def release(self, id: str) -> Any: ...


@dataclass(frozen=True)
class EffectOptions:
    """The options of ``ctx.effect``."""

    policy: Policy = "reconcile"
    classify: Classify = default_classify
    payload: dict[str, Any] = field(default_factory=dict)
    """A summary that the reconcile check reads. Never a secret value."""
    quota: tuple[QuotaItem, ...] = ()

    def __post_init__(self) -> None:
        if self.policy not in POLICIES:
            raise LaunchwrightError(
                "queue.effect.policy",
                f"effect policy {self.policy!r} is invalid; use reconcile, idempotent or manual",
                context={"policy": self.policy},
            )


@dataclass(frozen=True)
class Done:
    """A reconcile answer: the effect happened. ``result`` becomes the saved result."""

    result: Any = None


@dataclass(frozen=True)
class NotDone:
    """A reconcile answer: the effect did not happen. The job calls again."""


@dataclass(frozen=True)
class Unknown:
    """A reconcile answer: the check cannot tell yet. It runs again later."""


type Reconciled = Done | NotDone | Unknown


def result_text(name: str, result: Any, max_bytes: int = MAX_EFFECT_RESULT_BYTES) -> str:
    """The JSON text of an effect result. Raise ``queue.effect.result`` above ``max_bytes``
    (settings ``queue.effects.resultMaxBytes``)."""
    try:
        text = json.dumps(result, separators=(",", ":"))
    except (TypeError, ValueError) as error:
        raise LaunchwrightError(
            "queue.effect.result",
            f"the result of effect '{name}' is not a JSON value",
            context={"name": name},
        ) from error
    if len(text.encode()) > max_bytes:
        raise LaunchwrightError(
            "queue.effect.result",
            f"the result of effect '{name}' is larger than {max_bytes} bytes",
            context={"name": name},
        )
    return text


def lease_lost(job_id: str) -> LaunchwrightError:
    """The error of a worker that lost its lease before a call."""
    return LaunchwrightError(
        "queue.lease.lost",
        f"job {job_id} lost its lease; the effect call did not run",
        context={"id": job_id},
    )

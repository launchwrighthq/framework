"""The reconciler: settles ``uncertain`` effects with the checks a project registers.

``done`` confirms the effect and ``not_done`` fails it; each resumes the waiting job. ``unknown``
or an error of the check tries again later with the job backoff. After ``max_checks`` checks the
effect escalates to an operator. A pass takes only the effects whose name it has a check for, so
a TS pass and a Python pass share one table. An effect whose check no pass took for
``orphan_s`` escalates too. TS twin: ``services/reconcile.mts``.
"""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import logging
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from launchwright.kernel import Clock, EventBus, LaunchwrightError, SystemClock, define_event

from ..drivers.queue.contract import error_text
from .effect_store import EffectStore
from .effects import (
    MAX_EFFECT_RESULT_BYTES,
    Done,
    Effect,
    EffectQuota,
    NotDone,
    Reconciled,
    result_text,
    settled_event,
)
from .interval import IntervalRunner
from .job import DEFAULT_BACKOFF, Backoff, backoff_ms
from .ledger import QUOTA_HOLD_KEY, Resume, maybe_await

ESCALATED = define_event("queue.effect.escalated")
"""Payload ``{id, name, key, job_id, checks, reason}``."""
RECONCILE_TASK = "queue.effects.reconcile"
CHECK_LEASE_MS = 300_000
"""How long a pass holds a claimed effect for its check. A pass that stops lets it fall due
again after this."""
ORPHAN_SECONDS = 600
"""The default of settings ``queue.effects.orphanSeconds``."""
NO_CHECK = "no check is registered for the effect name"


def reconcile_lock(names: Iterable[str]) -> str:
    """The leader lock of the pass of a process with the checks ``names``. The replicas of one
    app share it. An app or a runtime with other checks gets its own lock and its own pass."""
    joined = "\n".join(sorted(names))
    return f"{RECONCILE_TASK}:{hashlib.sha256(joined.encode()).hexdigest()[:12]}"

type Check = Callable[[Effect], Reconciled | Awaitable[Reconciled]]


@dataclass(frozen=True)
class ReconcilerDef:
    """The check of one effect name."""

    name: str
    check: Check


def reconciler(name: str) -> Callable[[Check], ReconcilerDef]:
    """Decorate a check ``(effect) -> Done | NotDone | Unknown``, a ``def`` or an
    ``async def``, for the effects named ``name``."""

    def wrap(check: Check) -> ReconcilerDef:
        return ReconcilerDef(name, check)

    return wrap


class Reconciler:
    """One reconcile pass over the due ``uncertain`` effects of ``store``."""

    def __init__(
        self,
        store: EffectStore,
        resume: Resume,
        checks: Iterable[ReconcilerDef],
        *,
        quota: EffectQuota | None = None,
        max_checks: int = 10,
        every_s: float = 30,
        orphan_s: float = ORPHAN_SECONDS,
        check_lease_ms: int = CHECK_LEASE_MS,
        backoff: Backoff = DEFAULT_BACKOFF,
        batch: int = 100,
        result_max_bytes: int = MAX_EFFECT_RESULT_BYTES,
        events: EventBus | None = None,
        clock: Clock | None = None,
        logger: logging.Logger | None = None,
    ) -> None:
        self.store = store
        self._resume = resume
        self.checks = {c.name: c for c in checks}
        self._quota = quota
        self._max_checks = max_checks
        self._result_max_bytes = result_max_bytes
        self.every_s = every_s
        self.orphan_s = orphan_s
        self._check_lease_ms = check_lease_ms
        self._backoff = backoff
        self._batch = batch
        self._events = events
        self._clock: Clock = clock or SystemClock()
        self._log = logger or logging.getLogger("launchwright.queue")

    def schedule(self, runner: IntervalRunner) -> None:
        """Run the pass every ``every_s`` seconds (settings ``queue.effects.reconcileSeconds``) as
        task ``queue.effects.reconcile``, under the leader lock ``reconcile_lock`` of its checks
        when ``runner`` has a database."""
        runner.every(
            RECONCILE_TASK, self.every_s, self.run_once, lock=lambda: reconcile_lock(self.checks)
        )

    async def run_once(self) -> int:
        """Check each due effect once, then escalate the orphans. Return the count of effects
        handled."""
        names = list(self.checks)
        due = await self.store.due(self._batch, names, self._check_lease_ms)
        for effect in due:
            await self._check(effect)
        before = self._clock.now() - timedelta(seconds=self.orphan_s)
        orphans = await self.store.orphans(names, before, self._batch)
        for effect in orphans:
            await self._report(effect, effect.checks, NO_CHECK)
        return len(due) + len(orphans)

    async def _check(self, effect: Effect) -> None:
        found = self.checks.get(effect.name)
        if found is None:
            await self._escalate(effect, NO_CHECK)
            return
        try:
            answer = await _answer(found.check, effect)
        except Exception as error:  # noqa: BLE001 - a failed check counts as an unknown answer
            self._log.warning("queue.effect.check_failed id=%s: %s", effect.id, error_text(error))
            answer = None
        if isinstance(answer, Done):
            await self._done(effect, answer.result)
        elif isinstance(answer, NotDone):
            await self._not_done(effect)
        elif effect.checks + 1 >= self._max_checks:
            await self._escalate(effect, f"{self._max_checks} checks gave no answer")
        else:
            delay = backoff_ms(effect.checks + 1, self._backoff)
            await self.store.checked(effect.id, self._clock.now() + timedelta(milliseconds=delay))

    async def _done(self, effect: Effect, result: Any) -> None:
        text = result_text(effect.name, result, self._result_max_bytes)
        if await self.store.confirm(effect.id, text):
            await self._hold(effect, "commit")
            await self._resume(settled_event(effect.id))

    async def _not_done(self, effect: Effect) -> None:
        if await self.store.fail(effect.id, "reconcile: not done", source="uncertain"):
            await self._hold(effect, "release")
            await self._resume(settled_event(effect.id))

    async def decide(self, effect_id: str, decision: Done | NotDone) -> None:
        """Settle an ``uncertain`` effect by an operator decision and resume its job, as TS
        ``Reconciler.decide`` does. The caller writes the audit row. Raise
        ``queue.effect.state`` when the effect is not ``uncertain``."""
        effect = await self.store.row(effect_id)
        if effect is None or effect.state != "uncertain":
            raise LaunchwrightError(
                "queue.effect.state",
                f"cannot settle effect {effect_id}: it is not uncertain",
                context={"id": effect_id, "state": None if effect is None else effect.state},
            )
        if isinstance(decision, Done):
            await self._done(effect, decision.result)
        else:
            await self._not_done(effect)

    async def _hold(self, effect: Effect, action: str) -> None:
        hold = effect.payload.get(QUOTA_HOLD_KEY)
        if isinstance(hold, str) and self._quota is not None:
            await maybe_await(getattr(self._quota, action)(hold))

    async def _escalate(self, effect: Effect, reason: str) -> None:
        if await self.store.checked(effect.id, None):
            await self._report(effect, effect.checks + 1, reason)

    async def _report(self, effect: Effect, checks: int, reason: str) -> None:
        self._log.error(
            "queue.effect.escalated id=%s name=%s job=%s: %s",
            effect.id,
            effect.name,
            effect.job_id,
            reason,
        )
        if self._events is not None:
            payload = {
                "id": effect.id,
                "name": effect.name,
                "key": effect.key,
                "job_id": effect.job_id,
                "checks": checks,
                "reason": reason,
            }
            await self._events.emit(ESCALATED, payload)


async def _answer(check: Check, effect: Effect) -> Reconciled:
    if inspect.iscoroutinefunction(check):
        answer: Any = await check(effect)
    else:
        answer = await asyncio.to_thread(check, effect)
        if inspect.isawaitable(answer):
            answer = await answer
    if answer is None:
        raise LaunchwrightError(
            "queue.effect.check", f"the check of effect '{effect.name}' returned None"
        )
    return answer  # type: ignore[no-any-return]

"""The ``ctx.effect`` algorithm, in two halves around the external call.

``begin`` reads the row and decides: return the saved result, wait, or call. Before a call it holds
the quota and moves the row to ``submitted`` in one fenced statement that commits. ``settle``
records the outcome of the call. The async and the sync job context share both halves; only the
call between them differs.
"""

from __future__ import annotations

import inspect
import json
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, NoReturn, cast

from launchwright.kernel import LaunchwrightError

from ..drivers.queue.contract import error_text, uuid7
from .effect_store import EffectStore
from .effects import (
    MAX_EFFECT_RESULT_BYTES,
    Classify,
    Effect,
    EffectOptions,
    EffectQuota,
    Policy,
    lease_lost,
    result_text,
    settled_event,
)
from .job import PermanentJobError, WaitFor

#: The payload key that keeps the quota hold of an effect for the reconciler.
QUOTA_HOLD_KEY = "quota_hold"
_log = logging.getLogger("launchwright.queue")

type Resume = Callable[[str], Awaitable[int]]


@dataclass(frozen=True)
class Call:
    """``begin`` decided to call: the row is ``submitted`` and the call may start."""

    effect: Effect
    hold: str | None


@dataclass(frozen=True)
class Saved:
    """``begin`` found a confirmed row: the call must not run."""

    result: Any
    id: str | None = None
    """The id of the confirmed row."""


def submit_sources(policy: str) -> list[str]:
    """The states that a move to ``submitted`` may leave for an effect of ``policy``. A missing
    row counts as allowed."""
    found = ["reserved", "failed"]
    if policy == "idempotent":
        found += ["submitted", "uncertain"]
    return found


def kept_hold(row: Effect | None) -> str | None:
    """The quota hold of a ``submitted`` or ``uncertain`` row, which a call again with the same
    key keeps. A ``failed`` row released its hold, so its next call reserves a new one."""
    if row is None or row.state not in ("submitted", "uncertain"):
        return None
    hold = row.payload.get(QUOTA_HOLD_KEY)
    return hold if isinstance(hold, str) else None


def decide(row: Effect | None, options: EffectOptions) -> Saved | None:
    """The start of ``ctx.effect`` (contract rule ``start``): the saved result of a confirmed
    row, None to call, or ``WaitFor`` raised while the outcome is open."""
    if row is None or row.state in ("reserved", "failed"):
        return None
    if row.state == "confirmed":
        return Saved(row.result, row.id)
    if options.policy == "idempotent":
        return None
    raise WaitFor(settled_event(row.id))


async def maybe_await[T](value: T | Awaitable[T]) -> T:
    if inspect.isawaitable(value):
        return await value
    return value


class EffectLedger:
    """The effects of the jobs of one worker. ``resume`` is the driver's ``resume``: a settled
    effect wakes the jobs that wait for it."""

    def __init__(
        self,
        store: EffectStore,
        resume: Resume,
        quota: EffectQuota | None = None,
        *,
        result_max_bytes: int = MAX_EFFECT_RESULT_BYTES,
    ) -> None:
        """``result_max_bytes`` is the settings ``queue.effects.resultMaxBytes``."""
        self.store = store
        self.resume = resume
        self._quota = quota
        self._result_max_bytes = result_max_bytes

    async def begin(
        self, job_id: str, owner: str, name: str, key: str, options: EffectOptions
    ) -> Call | Saved:
        """Decide what ``ctx.effect`` does. Raise ``WaitFor`` when the job must wait for the
        effect, and ``queue.lease.lost`` when the lease ended."""
        for _ in range(3):
            row = await self.store.get(name, key)
            decided = decide(row, options)
            if decided is not None:
                return decided
            effect_id = row.id if row is not None else uuid7()
            kept = kept_hold(row)
            hold = kept if kept is not None else await self._hold(effect_id, name, key, options)
            payload = dict(options.payload)
            if hold is not None:
                payload[QUOTA_HOLD_KEY] = hold
            allowed = submit_sources(options.policy)
            submitted = await self.store.submit(
                effect_id, job_id, owner, name, key, options.policy, payload, allowed
            )
            if submitted is not None:
                return Call(submitted, hold)
            # A kept hold belongs to the row, and whoever moved the row settles it.
            if kept is None:
                await self._release(hold)
            if not await self.store.lease_held(job_id, owner):
                raise lease_lost(job_id)
        raise LaunchwrightError(
            "queue.effect.busy",
            f"effect '{name}' changed three times during one submit",
            context={"name": name},
        )

    async def open(
        self, job_id: str, owner: str, name: str, key: str, options: EffectOptions
    ) -> Call | Saved:
        """``begin`` of a split effect (``ctx.effect_begin``). A ``submitted`` row of the same
        job is an effect that an earlier call of the job began and did not settle: it continues
        with no new submit."""
        row = await self.store.get(name, key)
        if row is not None and row.state == "submitted" and row.job_id == job_id:
            return Call(row, kept_hold(row))
        return await self.begin(job_id, owner, name, key, options)

    async def settle(
        self,
        job_id: str,
        name: str,
        key: str,
        result: Any,
        error: BaseException | None,
        classify: Classify,
    ) -> Any:
        """The end of a split effect (``ctx.effect_settle``): record ``error`` as ``failed``
        does, else ``result`` as ``succeeded`` does. A confirmed row returns its saved result.
        Raise ``queue.effect.state`` when no ``submitted`` row of this job holds the pair."""
        row = await self.store.get(name, key)
        if row is not None and row.state == "confirmed":
            return row.result
        if row is None or row.state != "submitted" or row.job_id != job_id:
            raise LaunchwrightError(
                "queue.effect.state",
                f"effect '{name}' has no begun call of job {job_id} to settle",
                context={"name": name, "state": None if row is None else row.state},
            )
        call = Call(row, kept_hold(row))
        options = EffectOptions(cast(Policy, row.policy), classify, row.payload)
        if error is not None:
            await self.failed(call, error, options)
        return await self.succeeded(call, result)

    async def _hold(
        self, effect_id: str, name: str, key: str, options: EffectOptions
    ) -> str | None:
        """Reserve the quota of the effect with the effect id as owner."""
        if not options.quota:
            return None
        if self._quota is None:
            raise LaunchwrightError(
                "queue.effect.quota",
                f"effect '{name}' holds a quota, and the worker has no quota hook",
                context={"name": name},
            )
        items = [item.as_input() for item in options.quota]
        held = await maybe_await(self._quota.reserve(items, effect_id))
        if getattr(held, "refused", False) is True:
            retry_after = getattr(held, "retry_after_ms", 0)
            raise WaitFor.after(f"effect.quota:{name}:{key}", int(retry_after))
        hold_id = getattr(held, "id", None)
        if not isinstance(hold_id, str):
            raise LaunchwrightError(
                "queue.effect.quota",
                f"the quota hook gave effect '{name}' no hold id",
                context={"name": name},
            )
        return hold_id

    async def _settled(self, effect: Effect, moved: bool, hold: str | None, action: str) -> None:
        """After a move to ``confirmed`` or ``failed``: commit or release the quota hold and wake
        the jobs that wait for the effect. A move that found another state changes nothing: a
        late worker never undoes the reconciler (contract rule ``lateResult``)."""
        if not moved:
            return
        if hold is not None and self._quota is not None:
            await maybe_await(getattr(self._quota, action)(hold))
        await self.resume(settled_event(effect.id))

    async def _release(self, hold: str | None) -> None:
        if hold is not None and self._quota is not None:
            await maybe_await(self._quota.release(hold))

    async def succeeded(self, call: Call, result: Any) -> Any:
        """Record a call that returned. The result comes back as JSON gives it, so a first run
        and a run that reads the saved result see equal values."""
        effect = call.effect
        try:
            text = result_text(effect.name, result, self._result_max_bytes)
        except LaunchwrightError as error:
            moved = await self.store.confirm(effect.id, "null")
            await self._settled(effect, moved, call.hold, "commit")
            raise PermanentJobError(error.message, context=error.context) from error
        moved = await self.store.confirm(effect.id, text)
        await self._settled(effect, moved, call.hold, "commit")
        return json.loads(text)

    async def failed(
        self, call: Call, error: BaseException, options: EffectOptions
    ) -> NoReturn:
        """Record a call that raised, then raise: the error itself when nothing happened at the
        provider or the policy calls again, else ``WaitFor`` on the settled event."""
        effect, text = call.effect, error_text(error)
        if options.classify(error) == "refused":
            moved = await self.store.fail(effect.id, text)
            await self._settled(effect, moved, call.hold, "release")
            raise error
        await self.store.uncertain(effect.id, text)
        _log.warning("queue.effect.uncertain name=%s id=%s: %s", effect.name, effect.id, text)
        if options.policy == "idempotent":
            raise error
        raise WaitFor(settled_event(effect.id)) from error

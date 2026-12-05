"""What a handler gets besides its payload: ``JobContext`` for an ``async def`` handler and
``SyncJobContext`` for a ``def`` handler of the ``SyncWorker``."""

from __future__ import annotations

import asyncio
import inspect
import logging
import threading
from collections.abc import Awaitable, Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, NoReturn, Protocol

from launchwright.kernel import LaunchwrightError, SyncRunner

from .effects import Classify, EffectOptions, Policy, QuotaItem, default_classify, lease_lost
from .job import WaitFor
from .ledger import Call, EffectLedger, Saved

type SaveState = Callable[[Any], Awaitable[None]]
"""Saves ``state_data`` of the running job under its lease."""


@dataclass(frozen=True)
class EffectBegun:
    """What ``ctx.effect_begin`` found. ``done`` is True for a confirmed effect: ``result`` is
    its saved result, and the call must not run. Else the row is ``submitted`` and the call may
    start; ``ctx.effect_settle`` records its outcome, in this call of the handler or a later
    one."""

    id: str
    done: bool
    result: Any = None


def begun(found: Call | Saved) -> EffectBegun:
    """The ``EffectBegun`` of a ledger answer."""
    if isinstance(found, Saved):
        return EffectBegun(found.id or "", True, found.result)
    return EffectBegun(found.effect.id, False)


def no_state(kind: str) -> LaunchwrightError:
    """The error of ``ctx.save_state`` on a driver with no ``state_data`` column."""
    return LaunchwrightError(
        "queue.job.state_data",
        f"job '{kind}' saves state, and the queue driver has no state_data column",
        context={"kind": kind},
    )


def effect_options(
    options: EffectOptions | None,
    policy: Policy,
    classify: Classify,
    payload: Mapping[str, Any] | None,
    quota: Iterable[QuotaItem | Mapping[str, Any]],
) -> EffectOptions:
    """The ``EffectOptions`` of one ``ctx.effect`` call."""
    if options is not None:
        return options
    items = tuple(QuotaItem.of(q) for q in quota)
    return EffectOptions(policy, classify, dict(payload or {}), items)


async def run_effect(
    ledger: EffectLedger,
    holder: tuple[str, str],
    name: str,
    key: str,
    call: Callable[[str], Any],
    options: EffectOptions,
) -> Any:
    """The ``ctx.effect`` algorithm around an ``async`` or sync ``call``. ``holder`` is the pair
    (job id, lease owner) that the move to ``submitted`` checks."""
    begun = await ledger.begin(holder[0], holder[1], name, key, options)
    if not isinstance(begun, Call):
        return begun.result
    try:
        result = call(key)
        if inspect.isawaitable(result):
            result = await result
    except Exception as error:  # noqa: BLE001 - the ledger records every call error
        await ledger.failed(begun, error, options)
    return await ledger.succeeded(begun, result)


def no_ledger(kind: str) -> LaunchwrightError:
    """The error of ``ctx.effect`` on a driver with no effect ledger."""
    return LaunchwrightError(
        "queue.effect.ledger",
        f"job '{kind}' calls ctx.effect, and the queue driver has no effect ledger",
        context={"kind": kind},
    )


def cancelled(job_id: str) -> LaunchwrightError:
    """The error of ``ctx.check()`` after an operator asked to cancel the job."""
    return LaunchwrightError(
        "queue.job.cancelled", f"an operator asked to cancel job {job_id}", context={"id": job_id}
    )


class _Flag(Protocol):
    def is_set(self) -> bool: ...


class JobControls:
    """``check``, ``wait_for`` and ``cancel_requested`` of both job contexts. The worker sets
    ``lease_lost`` when the lease ends and ``cancel`` when an operator asks to cancel."""

    id: str
    lease_lost: _Flag
    cancel: _Flag

    @property
    def cancel_requested(self) -> bool:
        """True after an operator asked to cancel the job."""
        return self.cancel.is_set()

    def check(self) -> None:
        """Raise ``queue.lease.lost`` after a lost lease, and ``queue.job.cancelled`` after a
        cancel request."""
        if self.lease_lost.is_set():
            raise lease_lost(self.id)
        if self.cancel.is_set():
            raise cancelled(self.id)

    def wait_for(self, event: str, timeout: float | None = None) -> NoReturn:
        """Leave ``running`` for ``waiting`` until ``event``, at most ``timeout`` seconds. The
        attempt does not count, and the handler runs again from its start after the event."""
        if timeout is None:
            raise WaitFor(event)
        raise WaitFor.after(event, round(timeout * 1000))


@dataclass
class JobContext(JobControls):
    """The context of an ``async def`` handler."""

    id: str
    kind: str
    attempts: int
    max_attempts: int
    tenant_id: str | None
    last_error: str | None
    lease_lost: asyncio.Event
    """Set when the worker loses the lease: the job was cancelled or another worker took it."""
    log: logging.Logger
    owner: str = ""
    ledger: EffectLedger | None = None
    cancel: asyncio.Event = field(default_factory=asyncio.Event)
    """Set at the heartbeat that sees ``cancel_requested_at``."""
    state: Any = None
    """The ``state_data`` that an earlier run saved, or None. ``save_state`` updates it."""
    saver: SaveState | None = None

    async def save_state(self, data: Any) -> None:
        """Save ``data`` (JSON, 64 KB at most) in ``queue_jobs.state_data`` under the job
        lease. The next run of the job, after a retry or a wait, reads it as ``state``."""
        if self.saver is None:
            raise no_state(self.kind)
        self.check()
        await self.saver(data)
        self.state = data

    async def effect_begin(
        self,
        name: str,
        key: str,
        *,
        policy: Policy = "reconcile",
        payload: Mapping[str, Any] | None = None,
        quota: Iterable[QuotaItem | Mapping[str, Any]] = (),
    ) -> EffectBegun:
        """The first half of ``effect``: decide and move the row to ``submitted``, with no
        call. Raise ``WaitFor`` while the outcome of an earlier call is open. A ``submitted``
        row of this job continues, so a later call of the handler gets the same effect."""
        if self.ledger is None:
            raise no_ledger(self.kind)
        self.check()
        chosen = effect_options(None, policy, default_classify, payload, quota)
        return begun(await self.ledger.open(self.id, self.owner, name, key, chosen))

    async def effect_settle(
        self,
        name: str,
        key: str,
        result: Any = None,
        *,
        error: BaseException | None = None,
        classify: Classify = default_classify,
    ) -> Any:
        """The second half of ``effect``: record ``result``, or ``error`` as ``effect`` records
        a raised call. Return the result as JSON gives it back."""
        if self.ledger is None:
            raise no_ledger(self.kind)
        return await self.ledger.settle(self.id, name, key, result, error, classify)

    async def effect(
        self,
        name: str,
        key: str,
        call: Callable[[str], Any],
        options: EffectOptions | None = None,
        *,
        policy: Policy = "reconcile",
        classify: Classify = default_classify,
        payload: Mapping[str, Any] | None = None,
        quota: Iterable[QuotaItem | Mapping[str, Any]] = (),
    ) -> Any:
        """Run ``call(key)`` at most once for the pair (``name``, ``key``) and return its
        result. A confirmed effect returns its saved result with no call."""
        if self.ledger is None:
            raise no_ledger(self.kind)
        self.check()
        chosen = effect_options(options, policy, classify, payload, quota)
        return await run_effect(self.ledger, (self.id, self.owner), name, key, call, chosen)


@dataclass
class SyncJobContext(JobControls):
    """The context of a ``def`` handler of the ``SyncWorker``. The heartbeat thread sets
    ``lease_lost`` and ``cancel``. The ledger runs on the worker's ``SyncRunner`` loop."""

    id: str
    kind: str
    attempts: int
    max_attempts: int
    tenant_id: str | None
    last_error: str | None
    log: logging.Logger
    owner: str
    runner: SyncRunner
    ledger: EffectLedger | None = None
    lease_lost: threading.Event = field(default_factory=threading.Event)
    cancel: threading.Event = field(default_factory=threading.Event)
    state: Any = None
    """The ``state_data`` that an earlier run saved, or None. ``save_state`` updates it."""
    saver: SaveState | None = None

    def save_state(self, data: Any) -> None:
        """``JobContext.save_state`` for a ``def`` handler."""
        if self.saver is None:
            raise no_state(self.kind)
        self.check()
        self.runner.run(self.saver(data))
        self.state = data

    def effect_begin(
        self,
        name: str,
        key: str,
        *,
        policy: Policy = "reconcile",
        payload: Mapping[str, Any] | None = None,
        quota: Iterable[QuotaItem | Mapping[str, Any]] = (),
    ) -> EffectBegun:
        """``JobContext.effect_begin`` for a ``def`` handler."""
        if self.ledger is None:
            raise no_ledger(self.kind)
        self.check()
        chosen = effect_options(None, policy, default_classify, payload, quota)
        return begun(self.runner.run(self.ledger.open(self.id, self.owner, name, key, chosen)))

    def effect_settle(
        self,
        name: str,
        key: str,
        result: Any = None,
        *,
        error: BaseException | None = None,
        classify: Classify = default_classify,
    ) -> Any:
        """``JobContext.effect_settle`` for a ``def`` handler."""
        if self.ledger is None:
            raise no_ledger(self.kind)
        settled = self.ledger.settle(self.id, name, key, result, error, classify)
        return self.runner.run(settled)

    def effect(
        self,
        name: str,
        key: str,
        call: Callable[[str], Any],
        options: EffectOptions | None = None,
        *,
        policy: Policy = "reconcile",
        classify: Classify = default_classify,
        payload: Mapping[str, Any] | None = None,
        quota: Iterable[QuotaItem | Mapping[str, Any]] = (),
    ) -> Any:
        """``JobContext.effect`` for a sync ``call``. The call runs on the handler's thread."""
        if self.ledger is None:
            raise no_ledger(self.kind)
        self.check()
        chosen = effect_options(options, policy, classify, payload, quota)
        ledger = self.ledger
        begun = self.runner.run(ledger.begin(self.id, self.owner, name, key, chosen))
        if not isinstance(begun, Call):
            return begun.result
        try:
            result = call(key)
        except Exception as error:  # noqa: BLE001 - the ledger records every call error
            self.runner.run(ledger.failed(begun, error, chosen))
        return self.runner.run(ledger.succeeded(begun, result))

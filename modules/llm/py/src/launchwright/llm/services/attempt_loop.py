"""The attempt loop of the llm service: the chain walk, retry and failover, the budget, the cap and
a ledger row per attempt."""

from __future__ import annotations

from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import aclosing
from dataclasses import dataclass, field
from typing import Any, cast

from launchwright.kernel import Clock, LaunchwrightError

from ..drivers.chat.contract import ThinkingDelta
from ..settings import LlmSettings
from .attempt_ledger import AttemptLedger
from .attempt_types import (
    AcceptRaised,
    Answer,
    Attempt,
    AttemptPlace,
    CallOptions,
    Check,
    Outcome,
    RouteInfo,
    RowBase,
    Run,
    Steps,
)
from .concurrency import ConcurrencyCap, Slot
from .errors import LlmError, as_llm_error
from .limits import CallBudget, LinkFailure, TaskLimits, call_limits, failure_lines, within
from .policies import ChainWalkInput, FailoverInput, LlmPolicies
from .profile_drivers import FailedLink, PreparedLink, ProfileDrivers
from .profiles import Profile
from .routing import RouteLink, RouteSource, Routing, resolve_chain


@dataclass
class AttemptLoopDeps:
    clock: Clock
    sleep: Callable[[float], Awaitable[None]]
    rand: Callable[[], float]
    policies: LlmPolicies
    cap: ConcurrencyCap | None = None


@dataclass
class _Call:
    """The state of one call across its links: the limits, the budget and the failed links."""

    base: RowBase
    source: RouteSource
    limits: TaskLimits
    budget: CallBudget
    failures: list[LinkFailure] = field(default_factory=list)


@dataclass
class _Tried:
    """What one attempt got before it ended: a text or tool event, the outcome, the value."""

    emitted: bool = False
    out: Outcome | None = None
    value: Any = None


async def _step[T](events: AsyncIterator[T]) -> T | None:
    """The next event of a stream, or None at its end."""
    return await anext(events, None)


def _steps_of(run: Run) -> Steps:
    """The steps of a call with no stream: one outcome."""

    async def steps(driver: Any, a: Attempt) -> AsyncGenerator[Any]:
        yield await run(driver, a)

    return steps


class AttemptLoop:
    def __init__(
        self,
        settings: LlmSettings,
        routing: Routing,
        drivers: ProfileDrivers,
        ledger: AttemptLedger,
        deps: AttemptLoopDeps,
    ) -> None:
        self._settings = settings
        self._routing = routing
        self._drivers = drivers
        self._ledger = ledger
        self._deps = deps
        self._clock = deps.clock

    def _chain(self, task: str, opts: CallOptions) -> tuple[list[RouteLink], RouteSource]:
        """The links of a call. A bad request chain is a caller error."""
        try:
            links, source, _ = resolve_chain(
                self._routing, task, tenant=opts.tenant, locale=opts.locale, request=opts.chain
            )
        except LaunchwrightError as exc:
            if opts.chain is not None:
                raise LlmError("invalid_request", exc.message) from exc
            raise
        if opts.chain is not None:
            unknown = [link.profile for link in links if link.profile not in self._drivers.profiles]
            if unknown:
                raise LlmError(
                    "invalid_request",
                    "The request chain names profiles that are not configured:"
                    f" {', '.join(unknown)}.",
                )
        return links, source

    def _backoff_ms(self, attempt: int, retry_after_ms: int | None) -> float:
        """The provider wait when given, else the exponential backoff with jitter."""
        if retry_after_ms is not None:
            return retry_after_ms
        r = self._settings.retry
        base: float = min(r.max_ms, r.base_ms * 2 ** (attempt - 1))
        return round(base * (0.5 + self._deps.rand() * 0.5))

    def _limits(self, task: str, opts: CallOptions) -> tuple[TaskLimits, CallBudget]:
        """The limits of a call (the task limits, with the call limits over them) and a budget
        that starts now."""
        limits = call_limits(self._routing.limits.get(task, TaskLimits()), opts.limits)
        return limits, CallBudget(task, limits.budget_ms, lambda: self._clock.timestamp() * 1000)

    def _left_ms(self, ends: float | None) -> float | None:
        """The milliseconds until ``ends`` (a clock timestamp), or None without an end."""
        return None if ends is None else max(0.0, (ends - self._clock.timestamp()) * 1000)

    def _after_failure(
        self, err: LlmError, attempt: int, call: _Call, at: tuple[str, str]
    ) -> float | None:
        """The wait in ms before a retry of the same link, or None for the next link. Raises the
        error of a stop, and ``llm.budget.spent`` when the budget is spent or ends in the wait."""
        action, wait = self._deps.policies.failover(
            FailoverInput(err, attempt, call.limits, self._settings.retry, self._backoff_ms)
        )
        if action == "stop":
            raise err
        if call.budget.spent() or (action == "retry" and call.budget.outlasts(wait)):
            raise call.budget.error([*call.failures, (*at, err)])
        return wait if action == "retry" else None

    def _chain_failed(self, task: str, failures: list[LinkFailure]) -> LlmError:
        last = failures[-1][2] if failures else None
        err = LlmError(
            last.kind if last else "config",
            f'Every link of task "{task}" failed:\n' + failure_lines(failures),
            status=last.status if last else None,
            code="llm.chain.failed",
        )
        err.__cause__ = last
        return err

    def _lease_ms(self, p: Profile) -> int:
        r = self._settings.retry
        return p.timeout_ms * (r.attempts + 1) + r.max_ms * r.attempts + 5_000

    async def _slot(self, call: _Call, p: Profile, at: tuple[str, int]) -> Slot | None:
        """A slot of ``p``, with a wait that ends at the budget. None after a ``capacity`` failure
        of the link. Raises ``llm.budget.spent`` when the budget ends in the wait. A task in
        ``hold`` raises ``llm.capacity.held`` and tries no next link."""
        cap = self._deps.cap
        if not p.max_inflight or cap is None:
            return Slot()
        model, position = at
        wait_at = self._clock.now()
        slot = await cap.acquire(
            p.name, p.max_inflight, self._lease_ms(p), call.budget.remaining_ms()
        )
        if slot is not None:
            return slot
        task = call.base.task
        held = task in self._settings.hold
        message = f'Profile "{p.name}" stayed at its cap of {p.max_inflight} calls'
        err = LlmError(
            "capacity",
            f'{message}, and task "{task}" is in llm.hold.' if held else f"{message}.",
            profile=p.name,
            driver=p.driver,
            model=model,
            code="llm.capacity.held" if held else None,
        )
        place = AttemptPlace(p, model, position, 1)
        await self._ledger.record(call.base, place, wait_at, None, err)
        if held:
            raise err
        call.failures.append((p.name, model, err))
        if call.budget.spent():
            raise call.budget.error(call.failures)
        return None

    async def walk(self, base: RowBase, run: Run, check: Check | None = None) -> Answer:
        """Runs a call with no stream through the attempt loop."""
        async with aclosing(self.attempts(base, _steps_of(run), check=check)) as items:
            async for item in items:
                if isinstance(item, Answer):
                    return item
        raise LlmError("config", f'The attempt loop of task "{base.task}" gave no answer.')

    async def attempts(
        self,
        base: RowBase,
        steps: Steps,
        *,
        streaming: bool = False,
        check: Check | None = None,
    ) -> AsyncGenerator[Any]:
        """The one attempt loop of every call. Walks the chain within the limits of the call,
        retries a link or goes to the next one, and writes a ledger row per attempt. Yields the
        stream events of an attempt, then one ``Answer``. A failure after a text or tool event
        ends the call with that error. ``check`` runs on each outcome; its failure keeps the usage
        of the outcome in the ledger row."""
        limits, budget = self._limits(base.task, base.opts)
        chain, source = self._chain(base.task, base.opts)
        links = self._deps.policies.chain_walk(
            ChainWalkInput(base.task, source, chain, base.opts.tenant, base.opts.locale)
        )
        call = _Call(base, source, limits, budget)
        for position, link in enumerate(links):
            prep = self._drivers.prepare(link, streaming)
            if isinstance(prep, FailedLink):
                if prep.profile is not None:
                    place = AttemptPlace(prep.profile, prep.model or "-", position, 1)
                    await self._ledger.record(base, place, self._clock.now(), None, prep.err)
                call.failures.append((link.profile, prep.model, prep.err))
                continue
            slot = await self._slot(call, prep.profile, (prep.model, position))
            if slot is None:
                continue
            try:
                tries = self._link_attempts(call, link, prep, position, steps, check)
                async with aclosing(tries) as items:
                    async for item in items:
                        yield item
                        if isinstance(item, Answer):
                            return
            finally:
                await slot.release()
        raise self._chain_failed(base.task, call.failures)

    async def _link_attempts(
        self,
        call: _Call,
        link: RouteLink,
        prep: PreparedLink,
        position: int,
        steps: Steps,
        check: Check | None,
    ) -> AsyncGenerator[Any]:
        """The attempts on one link. Yields the stream events and the ``Answer``, ends with no
        answer to go to the next link, or raises the error that ends the call."""
        p, model = prep.profile, prep.model
        attempt = 1
        while True:
            if call.budget.spent():
                raise call.budget.error(call.failures)
            place = AttemptPlace(p, model, position, attempt)
            started_at = self._clock.now()
            tried = _Tried()
            raised: Exception | None = None
            one = self._attempt(call, link, prep, place, steps, check, tried)
            try:
                async with aclosing(one) as items:
                    async for item in items:
                        yield item
            except AcceptRaised as exc:
                raised = exc.raised
                err = LlmError("other", str(exc), driver=p.driver, profile=p.name, model=model)
            except Exception as exc:  # noqa: BLE001 - classified below: retry, next link or raise
                err = as_llm_error(exc, driver=p.driver, profile=p.name, model=model)
            else:
                # _attempt ends without an error only after it sets the outcome.
                out = cast(Outcome, tried.out)
                await self._ledger.record(call.base, place, started_at, out, None)
                route = RouteInfo(
                    call.base.task, call.source, p.name, p.driver, out.model, position, attempt
                )
                yield Answer(tried.value, route)
                return
            await self._ledger.record(call.base, place, started_at, tried.out, err)
            if raised is not None:
                raise raised
            if tried.emitted:
                raise err
            wait = self._after_failure(err, attempt, call, (p.name, model))
            if wait is None:
                call.failures.append((p.name, model, err))
                return
            await self._deps.sleep(wait / 1000)
            attempt += 1

    async def _attempt(
        self,
        call: _Call,
        link: RouteLink,
        prep: PreparedLink,
        place: AttemptPlace,
        steps: Steps,
        check: Check | None,
        tried: _Tried,
    ) -> AsyncGenerator[Any]:
        """One attempt within the attempt timeout. Yields the stream events. Puts the outcome and
        the checked value in ``tried``."""
        p, model = prep.profile, prep.model
        ms = call.budget.attempt_ms(call.limits.timeout_ms)
        ends = None if ms is None else self._clock.timestamp() + ms / 1000
        facts = {"driver": p.driver, "profile": p.name, "model": model}
        api_key = await within(
            self._drivers.api_key_of(p), self._left_ms(ends), self._clock, **facts
        )
        a = Attempt(p, link, model, api_key, place.position, place.attempt)
        async with aclosing(steps(prep.driver, a)) as items:
            while tried.out is None:
                item = await within(_step(items), self._left_ms(ends), self._clock, **facts)
                if item is None:
                    raise LlmError(
                        "malformed",
                        "The stream ended without a finish event.",
                        driver=p.driver,
                        profile=p.name,
                        model=model,
                    )
                if isinstance(item, Outcome):
                    tried.out = item
                    continue
                tried.emitted = tried.emitted or not isinstance(item, ThinkingDelta)
                yield item
        tried.value = tried.out.value if check is None else check(tried.out.value, a)

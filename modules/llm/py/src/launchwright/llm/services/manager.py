"""The llm service: profiles, routing, retry and failover, the ledger, prices, prompts and the cap.

The same rules as the TS ``LlmManager``: retry the same link on a 429, a 5xx, a timeout or a network
error (with backoff and ``retry-after``); go to the next link on any other failure; stop at once on
a malformed request (HTTP 400 or 422) and report it as a caller error (``llm.request.invalid``),
unless ``on_invalid`` of the limits is ``next``. An answer cut at ``max_tokens`` (unless
``on_truncated`` is ``accept``), a blank answer, a refusal, an answer that does not parse as the
schema asks and an answer that ``accept`` rejects are failures. Each attempt writes
one ledger row, failures included; a failed answer keeps its tokens and cost.
"""

from __future__ import annotations

import logging
import random
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable, Mapping
from contextlib import aclosing
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from launchwright.kernel import BootError, Clock, SystemClock

from ..drivers.chat.contract import (
    ChatCall,
    ChatDriver,
    ChatResult,
    Finish,
    TextDelta,
    ThinkingDelta,
    ToolCallEvent,
)
from ..settings import LlmSettings
from .attempt_ledger import AttemptLedger, PriceLookup
from .attempt_loop import AttemptLoop, AttemptLoopDeps
from .attempt_types import Answer, Attempt, CallOptions, Outcome, RouteInfo, RowBase
from .chat_request import Accept, ChatRequest, assemble, chat_call, check_chat, request_chars
from .concurrency import ConcurrencyCap
from .errors import LlmError
from .ledger import LedgerSink
from .limits import TaskLimits, call_limits
from .max_tokens import MaxTokensDefault
from .policies import LlmPolicies
from .profile_drivers import KeyResolver, ProfileDrivers
from .profiles import DriverFactories, Profile, build_profile
from .prompt_store import PostgresPromptOverrides
from .prompts import Library, Rendered
from .routing import Override, Routing, check_routing, parse_chain

__all__ = [
    "Accept",
    "CallOptions",
    "ChatRequest",
    "KeyResolver",
    "LlmChatResult",
    "LlmManager",
    "PriceLookup",
    "RouteInfo",
    "assemble",
    "prompt_library",
    "request_chars",
]


@dataclass
class LlmChatResult:
    result: ChatResult
    route: RouteInfo
    json: Any = None

    @property
    def text(self) -> str:
        return self.result.text


def _routing(settings: LlmSettings) -> Routing:
    return Routing(
        tasks=settings.tasks,
        overrides=[Override(o.tasks, o.when.locale, o.when.tenant) for o in settings.overrides],
        fallback=settings.fallback,
        limits={
            task: TaskLimits(
                lim.timeout_ms, lim.attempts, lim.budget_ms, lim.on_invalid, lim.on_truncated
            )
            for task, lim in settings.limits.items()
        },
    )


class LlmManager:
    """The llm service of Python. ``keys`` reads an API key by its reference (the Python secrets
    module has no store drivers, so the app passes the resolver). ``clock`` is the only source of
    time: the attempt timeout, the budget of a task (``limits.<task>``), the ledger start and the
    latency. ``sleep`` defaults to the sleep of ``clock``.

    The class is a facade over composed parts: ``ProfileDrivers`` builds the driver of each
    profile, ``AttemptLoop`` walks the chain, and ``AttemptLedger`` writes the rows."""

    def __init__(
        self,
        settings: LlmSettings | Mapping[str, Any],
        *,
        keys: KeyResolver | None = None,
        ledger: LedgerSink | None = None,
        prices: PriceLookup | None = None,
        cap: ConcurrencyCap | None = None,
        prompts: Library | None = None,
        overrides: PostgresPromptOverrides | None = None,
        log: logging.Logger | None = None,
        transport: Any = None,
        sdk_transport: Any = None,
        sleep: Callable[[float], Awaitable[None]] | None = None,
        rand: Callable[[], float] | None = None,
        clock: Clock | None = None,
        env_file: str = ".env",
        policies: LlmPolicies | None = None,
    ) -> None:
        self.settings = (
            settings
            if isinstance(settings, LlmSettings)
            else LlmSettings.model_validate(dict(settings))
        )
        self.profiles: dict[str, Profile] = {
            name: build_profile(name, cfg, transport, sdk_transport)
            for name, cfg in self.settings.profiles.items()
        }
        self.routing = _routing(self.settings)
        self.keys = keys
        self.ledger = ledger if self.settings.ledger.enabled else None
        self.prices = prices
        self.cap = cap
        self.prompts = prompts
        self.overrides = overrides
        self.log = log or logging.getLogger("launchwright.llm")
        self.env_file = env_file
        self.policies = policies or LlmPolicies()
        time: Clock = clock or SystemClock()
        self._drivers = ProfileDrivers(self.profiles, keys)
        self._max_tokens = MaxTokensDefault(self.settings.max_tokens_default, self.log)
        rows = AttemptLedger(self.ledger, prices, self.log, time, self.settings.prices.rates)
        deps = AttemptLoopDeps(time, sleep or time.sleep, rand or random.random, self.policies, cap)
        self._loop = AttemptLoop(self.settings, self.routing, self._drivers, rows, deps)

    def extend(self, driver: str, factories: DriverFactories) -> LlmManager:
        """Adds or replaces a driver. Profiles that name it build it at their next call."""
        self._drivers.extend(driver, factories)
        return self

    def _boot_error(self, key: str, reason: str) -> BootError:
        return BootError(
            "llm.config", f'key "{key}" {reason}', module="llm", key=key, env_file=self.env_file
        )

    def check_drivers(self) -> None:
        """The boot check of TS ``checkDrivers``: drivers, keys, caps, chains, models, prompts,
        and the names in ``hold``."""
        self._check_profiles()
        problems = check_routing(self.routing, list(self.profiles))
        if problems:
            raise self._boot_error(problems[0].key, problems[0].reason)
        self._check_chain_models()
        self._check_prompts_and_hold()

    def _check_profiles(self) -> None:
        for name, p in self.profiles.items():
            if not self._drivers.knows(p.driver):
                known = ", ".join(self._drivers.known())
                raise self._boot_error(
                    f"llm.profiles.{name}.driver",
                    f'names driver "{p.driver}", which is not known (known: {known})',
                )
            try:
                self._drivers.drivers_of(p)
            except LlmError as exc:
                key = exc.context.get("key", "driver")
                raise self._boot_error(
                    f"llm.profiles.{name}.{key}", f"is missing or invalid ({exc.message})"
                ) from exc
            if p.key_ref and self.keys is None:
                raise self._boot_error(
                    f"llm.profiles.{name}.keyRef", "needs a key resolver, and none is set"
                )
            if p.max_inflight and self.cap is None:
                raise self._boot_error(
                    f"llm.profiles.{name}.maxInflight", "needs the cache module, and no cap is set"
                )

    def _check_chain_models(self) -> None:
        chains = [(f"llm.tasks.{t}", c) for t, c in self.routing.tasks.items()]
        chains += [
            (f"llm.overrides.{i}.tasks.{t}", c)
            for i, o in enumerate(self.routing.overrides)
            for t, c in o.tasks.items()
        ]
        if self.routing.fallback:
            chains.append(("llm.fallback", self.routing.fallback))
        for key, chain in chains:
            for link in parse_chain(chain):
                p = self.profiles[link.profile]
                if not link.model and not p.default_model:
                    raise self._boot_error(
                        key,
                        f'names profile "{link.profile}" without a model,'
                        " and the profile has no defaultModel",
                    )

    def _check_prompts_and_hold(self) -> None:
        if self.prompts is not None:
            faults = self.prompts.check_all()
            if faults:
                raise self._boot_error(
                    "llm.prompts.dir",
                    "holds files outside the prompt format: " + "; ".join(faults[:5]),
                )
        routed = set(self.routing.tasks)
        routed.update(t for o in self.routing.overrides for t in o.tasks)
        if self.prompts is not None:
            routed.update(self.prompts.load(n).task for n in self.prompts.names())
        unrouted = [t for t in self.settings.hold if t not in routed]
        if unrouted:
            raise self._boot_error(
                "llm.hold",
                f'names task "{unrouted[0]}", which no task, override or prompt file routes',
            )

    def chat_driver(self, profile: str) -> ChatDriver | None:
        return self._drivers.chat_driver(profile)

    async def api_key_of(self, p: Profile) -> str | None:
        """The API key of a profile, read now. None for a profile without ``key_ref``."""
        return await self._drivers.api_key_of(p)

    def _check(
        self, task: str, accept: Accept | None, opts: CallOptions
    ) -> Callable[[Any, Attempt], tuple[ChatResult, Any]]:
        """The check of each chat answer, with ``accept`` of the request and ``on_truncated`` of
        the call limits."""
        limits = call_limits(self.routing.limits.get(task, TaskLimits()), opts.limits)

        def check(value: tuple[ChatResult, ChatCall], a: Attempt) -> tuple[ChatResult, Any]:
            return check_chat(self.policies, value, a, accept, limits.on_truncated)

        return check

    def _with_effort(self, task: str, req: ChatRequest) -> ChatRequest:
        """The request with the effort of ``llm.effort.<task>`` when the request sets none."""
        effort = self.settings.effort.get(task)
        return req if req.effort is not None or effort is None else replace(req, effort=effort)

    async def chat(
        self, task: str, req: ChatRequest, opts: CallOptions | None = None
    ) -> LlmChatResult:
        """Runs a chat task."""
        opts = opts or CallOptions()
        req = self._with_effort(task, req)
        system, messages, _ = assemble(req)
        base = RowBase(task, request_chars(system, messages), opts, req.prompt)

        async def run(driver: ChatDriver, a: Attempt) -> Outcome:
            call = chat_call(req, a, self._max_tokens.of(task, req.max_tokens, a))
            result = await driver.chat(call)
            return Outcome(
                (result, call), result.usage, result.model, len(result.text), result.stop_reason
            )

        answer = await self._loop.walk(base, run, self._check(task, req.accept, opts))
        result, parsed = answer.value
        return LlmChatResult(result, answer.route, parsed)

    async def stream(
        self, task: str, req: ChatRequest, opts: CallOptions | None = None
    ) -> AsyncIterator[TextDelta | ThinkingDelta | ToolCallEvent | LlmChatResult]:
        """Streams a chat task. Retry and failover work as in ``chat`` until the first text or tool
        event; after it a failure ends the stream. The last item is the LlmChatResult. The attempt
        timeout of the task covers the whole stream of one attempt. A request with ``accept``
        raises ``llm.request.invalid``, because a stream sends text before the check."""
        if req.accept is not None:
            raise LlmError(
                "invalid_request",
                "A stream request cannot carry accept: the stream sends text before the answer"
                " check runs. Use chat.",
            )
        opts = opts or CallOptions()
        req = self._with_effort(task, req)
        system, messages, _ = assemble(req)
        base = RowBase(task, request_chars(system, messages), opts, req.prompt)

        async def steps(driver: ChatDriver, a: Attempt) -> AsyncGenerator[Any]:
            call = chat_call(req, a, self._max_tokens.of(task, req.max_tokens, a))
            async for ev in driver.stream(call):
                if isinstance(ev, Finish):
                    result = ev.result
                    yield Outcome(
                        (result, call),
                        result.usage,
                        result.model,
                        len(result.text),
                        result.stop_reason,
                    )
                    return
                yield ev

        check = self._check(task, None, opts)
        items = self._loop.attempts(base, steps, streaming=True, check=check)
        async with aclosing(items) as events:
            async for item in events:
                if isinstance(item, Answer):
                    final, parsed = item.value
                    yield LlmChatResult(final, item.route, parsed)
                else:
                    yield item

    async def library(self) -> Library:
        """The prompt folder with the newest overrides applied."""
        if self.prompts is None:
            raise LlmError(
                "config",
                "No prompt folder is configured: set llm.prompts.dir.",
                code="llm.prompts.missing",
            )
        return (
            await self.overrides.library(self.prompts)
            if self.overrides is not None
            else self.prompts
        )

    async def prompt(self, name: str, **variables: Any) -> Rendered:
        """Renders the prompt call ``name`` (as ``chat/reply``)."""
        return (await self.library()).load(name).messages(**variables)

    async def run(
        self,
        name: str,
        variables: Mapping[str, Any] | None = None,
        req: ChatRequest | None = None,
        opts: CallOptions | None = None,
    ) -> LlmChatResult:
        """Renders the prompt call ``name`` and runs it as a chat on its task."""
        rendered = await self.prompt(name, **dict(variables or {}))
        return await self.chat(rendered.task, replace(req or ChatRequest(), prompt=rendered), opts)


def prompt_library(directory: str | None) -> Library | None:
    return Library(Path(directory)) if directory else None

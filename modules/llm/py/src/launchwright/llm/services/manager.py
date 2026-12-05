"""The llm service: profiles, routing, retry and failover, the ledger, prices, prompts and the cap.

The same rules as the TS ``LlmManager``: retry the same link on a 429, a 5xx, a timeout or a network
error (with backoff and ``retry-after``); go to the next link on any other failure; stop at once on
a malformed request (HTTP 400 or 422) and report it as a caller error (``llm.request.invalid``),
unless ``on_invalid`` of the limits is ``next``. A blank answer, a refusal, an answer that does not
parse as the schema asks and an answer that ``accept`` rejects are failures. Each attempt writes
one ledger row, failures included; a failed answer keeps its tokens and cost.
"""

from __future__ import annotations

import json
import logging
import random
import re
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable, Mapping, Sequence
from contextlib import aclosing
from dataclasses import dataclass, field, replace
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, Literal

from launchwright.kernel import BootError, Clock, LaunchwrightError, SystemClock

from ..drivers.chat.contract import (
    STREAM,
    AnswerSchema,
    CacheTtl,
    ChatCall,
    ChatDriver,
    ChatMessage,
    ChatResult,
    Effort,
    Finish,
    ImagePart,
    TextDelta,
    TextPart,
    ThinkingDelta,
    ToolCallEvent,
    ToolDef,
    ToolMessage,
    UserMessage,
    tool_text,
)
from ..settings import LlmSettings
from .concurrency import ConcurrencyCap, Slot
from .errors import LlmError, as_llm_error, error_summary, fails_over, retries_same
from .ledger import LedgerRow, LedgerSink
from .limits import CallBudget, LinkFailure, TaskLimits, call_limits, failure_lines, within
from .prices import Price, cost_of
from .profiles import DriverFactories, Profile, build_profile, builtin_drivers
from .prompt_store import PostgresPromptOverrides
from .prompts import Library, Rendered
from .routing import (
    Override,
    RouteLink,
    RouteSource,
    Routing,
    check_routing,
    parse_chain,
    resolve_chain,
)
from .types import ProfileOptions, ProviderOptions, Usage

type PriceLookup = Callable[[str, str, datetime], Awaitable[Price | None]]
type KeyResolver = Callable[[str], Awaitable[str | None]]
type _Run = Callable[[Any, _Attempt], Awaitable[_Outcome]]
type _Steps = Callable[[Any, _Attempt], AsyncGenerator[Any]]
"""One attempt: the stream events of the attempt, then one ``_Outcome``."""
type _Check = Callable[[Any, _Attempt], Any]
"""The check of an outcome value: gives the checked value or raises the failure of the attempt."""
type Accept = Callable[[ChatResult, Any], str | None]
"""The answer check of a chat request: None accepts, a string rejects with that reason."""


@dataclass
class CallOptions:
    """Who and what a call is for. ``chain`` replaces the routing of this one call. Each field
    that ``limits`` sets replaces the field of ``limits.<task>`` for this one call."""

    chain: str | None = None
    tenant: str | None = None
    locale: str | None = None
    actor: str | None = None
    job_id: str | None = None
    limits: TaskLimits | None = None


@dataclass
class ChatRequest:
    """A chat request. ``prompt`` is a rendered prompt file: its system message is the system
    prompt (unless ``system`` is set), its user messages come first, its schema is the answer
    schema (unless ``schema`` is set), and the ledger records its name and hash.

    ``profile_options`` is keyed by profile name. Each link gets only the options of its own
    profile, merged after ``provider_options``. The value ``OMIT`` removes a key from the body.

    ``accept`` checks each answer after the built-in checks, with the parsed JSON of a schema
    answer. A string rejects the answer (kind ``rejected``) and the next link runs. An error that
    it raises ends the call unchanged. ``stream`` refuses a request with ``accept``."""

    messages: Sequence[ChatMessage] = ()
    system: str | None = None
    system_cache: CacheTtl | None = None
    prompt: Rendered | None = None
    tools: Sequence[ToolDef] = ()
    tool_choice: Literal["auto", "required", "none"] | None = None
    max_tokens: int | None = None
    temperature: float | None = None
    schema: AnswerSchema | None = None
    thinking: Literal["auto", "on", "off"] | None = None
    effort: Effort | None = None
    provider_options: ProviderOptions = field(default_factory=dict)
    profile_options: ProfileOptions = field(default_factory=dict)
    accept: Accept | None = None


@dataclass
class RouteInfo:
    task: str
    source: RouteSource
    profile: str
    driver: str
    model: str
    position: int
    attempt: int


@dataclass
class LlmChatResult:
    result: ChatResult
    route: RouteInfo
    json: Any = None

    @property
    def text(self) -> str:
        return self.result.text


@dataclass
class _Outcome:
    value: Any
    usage: Usage
    model: str
    response_chars: int


@dataclass
class _Base:
    task: str
    request_chars: int
    opts: CallOptions
    prompt: Rendered | None = None


@dataclass
class _Answer:
    """The value and the route of the link that answered."""

    value: Any
    route: RouteInfo


@dataclass
class _Attempt:
    profile: Profile
    link: RouteLink
    model: str
    api_key: str | None
    position: int
    attempt: int


class _AcceptError(Exception):
    """The error that an ``accept`` check raised. The attempt loop records the attempt and raises
    ``raised`` unchanged."""

    def __init__(self, raised: Exception) -> None:
        super().__init__(f"The answer check raised: {error_summary(raised)}")
        self.raised = raised


def assemble(req: ChatRequest) -> tuple[str | None, list[ChatMessage], AnswerSchema | None]:
    """The system prompt, messages and schema of a request, with a rendered prompt applied."""
    rendered = req.prompt.messages if req.prompt is not None else ()
    prompt_system = "\n\n".join(str(m["content"]) for m in rendered if m["role"] == "system")
    system = req.system if req.system is not None else (prompt_system or None)
    messages: list[ChatMessage] = [
        UserMessage(str(m["content"])) for m in rendered if m["role"] == "user"
    ]
    messages += list(req.messages)
    schema = req.schema
    if schema is None and req.prompt is not None and req.prompt.schema is not None:
        schema = AnswerSchema(
            dict(req.prompt.schema), req.prompt.name.split("/")[-1].replace("-", "_")
        )
    return system, messages, schema


def request_chars(system: str | None, messages: Sequence[ChatMessage]) -> int:
    n = len(system or "")
    for m in messages:
        if isinstance(m, ToolMessage):
            n += len(tool_text(m.result))
        elif isinstance(m, UserMessage):
            n += (
                len(m.content)
                if isinstance(m.content, str)
                else sum(len(p.text) for p in m.content if isinstance(p, TextPart))
            )
        else:
            n += len(m.content)
    return n


async def _step[T](events: AsyncIterator[T]) -> T | None:
    """The next event of a stream, or None at its end."""
    return await anext(events, None)


def _steps_of(run: _Run) -> _Steps:
    """The steps of a call with no stream: one outcome."""

    async def steps(driver: Any, a: _Attempt) -> AsyncGenerator[Any]:
        yield await run(driver, a)

    return steps


def parse_json_answer(text: str, *, driver: str, profile: str, model: str) -> Any:
    """Parses a JSON answer; a code fence around it is removed. Raises ``malformed``."""
    fenced = re.fullmatch(r"```(?:json)?\s*\n(.*?)\n```\s*", text.strip(), re.DOTALL)
    body = fenced[1] if fenced else text
    try:
        return json.loads(body)
    except ValueError as exc:
        raise LlmError(
            "malformed",
            f"The answer is not JSON: {text[:200]}",
            driver=driver,
            profile=profile,
            model=model,
        ) from exc


class LlmManager:
    """The llm service of Python. ``keys`` reads an API key by its reference (the Python secrets
    module has no store drivers, so the app passes the resolver). ``clock`` is the only source of
    time: the attempt timeout, the budget of a task (``limits.<task>``), the ledger start and the
    latency. ``sleep`` defaults to the sleep of ``clock``."""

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
        self.routing = Routing(
            tasks=self.settings.tasks,
            overrides=[
                Override(o.tasks, o.when.locale, o.when.tenant) for o in self.settings.overrides
            ],
            fallback=self.settings.fallback,
            limits={
                task: TaskLimits(lim.timeout_ms, lim.attempts, lim.budget_ms, lim.on_invalid)
                for task, lim in self.settings.limits.items()
            },
        )
        self.keys = keys
        self.ledger = ledger if self.settings.ledger.enabled else None
        self.prices = prices
        self.cap = cap
        self.prompts = prompts
        self.overrides = overrides
        self.log = log or logging.getLogger("launchwright.llm")
        self._rand = rand or random.random
        self._clock: Clock = clock or SystemClock()
        self._sleep = sleep or self._clock.sleep
        self.env_file = env_file
        self._factories = builtin_drivers()
        self._built: dict[str, dict[str, Any]] = {}

    def extend(self, driver: str, factories: DriverFactories) -> LlmManager:
        """Adds or replaces a driver. Profiles that name it build it at their next call."""
        self._factories[driver] = factories
        for name, p in self.profiles.items():
            if p.driver == driver:
                self._built.pop(name, None)
        return self

    def _boot_error(self, key: str, reason: str) -> BootError:
        return BootError(
            "llm.config", f'key "{key}" {reason}', module="llm", key=key, env_file=self.env_file
        )

    def check_drivers(self) -> None:
        """The boot check of TS ``checkDrivers``: drivers, keys, caps, chains, models, prompts,
        and the names in ``hold``."""
        for name, p in self.profiles.items():
            if p.driver not in self._factories:
                known = ", ".join(self._factories)
                raise self._boot_error(
                    f"llm.profiles.{name}.driver",
                    f'names driver "{p.driver}", which is not known (known: {known})',
                )
            try:
                self._drivers(p)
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
        problems = check_routing(self.routing, list(self.profiles))
        if problems:
            raise self._boot_error(problems[0].key, problems[0].reason)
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

    def _drivers(self, p: Profile) -> dict[str, Any]:
        if p.name not in self._built:
            f = self._factories.get(p.driver)
            if f is None:
                raise LlmError(
                    "config",
                    f'Profile "{p.name}" names driver "{p.driver}", which is not known.',
                    profile=p.name,
                    driver=p.driver,
                )
            self._built[p.name] = {"chat": f.chat(p)} if f.chat is not None else {}
        return self._built[p.name]

    def chat_driver(self, profile: str) -> ChatDriver | None:
        p = self.profiles.get(profile)
        return None if p is None else self._drivers(p).get("chat")

    async def api_key_of(self, p: Profile) -> str | None:
        """The API key of a profile, read now. None for a profile without ``key_ref``."""
        if not p.key_ref:
            return None
        if self.keys is None:
            raise LlmError(
                "config",
                f'Profile "{p.name}" has keyRef but no key resolver is set.',
                profile=p.name,
                driver=p.driver,
            )
        key = await self.keys(p.key_ref)
        if not key:
            raise LlmError(
                "config",
                f'The secrets store has no value for key reference "{p.key_ref}"'
                f' of profile "{p.name}".',
                profile=p.name,
                driver=p.driver,
            )
        return key

    def _chain(self, task: str, opts: CallOptions) -> tuple[list[RouteLink], RouteSource]:
        try:
            links, source, _ = resolve_chain(
                self.routing, task, tenant=opts.tenant, locale=opts.locale, request=opts.chain
            )
        except LaunchwrightError as exc:
            if opts.chain is not None:
                raise LlmError("invalid_request", exc.message) from exc
            raise
        if opts.chain is not None:
            unknown = [link.profile for link in links if link.profile not in self.profiles]
            if unknown:
                raise LlmError(
                    "invalid_request",
                    "The request chain names profiles that are not configured:"
                    f" {', '.join(unknown)}.",
                )
        return links, source

    def _decide(self, err: LlmError, attempt: int, limits: TaskLimits) -> tuple[str, float]:
        if err.kind == "invalid_request" and limits.on_invalid == "next":
            return "next", 0
        if not fails_over(err.kind):
            return "stop", 0
        r = self.settings.retry
        retries = r.attempts if limits.attempts is None else limits.attempts
        if retries_same(err.kind) and attempt <= retries:
            if err.retry_after_ms is not None and err.retry_after_ms > r.max_ms:
                return "next", 0
            if err.retry_after_ms is not None:
                return "retry", err.retry_after_ms
            base = min(r.max_ms, r.base_ms * 2 ** (attempt - 1))
            return "retry", round(base * (0.5 + self._rand() * 0.5))
        return "next", 0

    def _limits(self, task: str, opts: CallOptions) -> tuple[TaskLimits, CallBudget]:
        """The limits of a call (the task limits, with the call limits over them) and a budget
        that starts now."""
        limits = call_limits(self.routing.limits.get(task, TaskLimits()), opts.limits)
        return limits, CallBudget(task, limits.budget_ms, lambda: self._clock.timestamp() * 1000)

    def _left_ms(self, ends: float | None) -> float | None:
        """The milliseconds until ``ends`` (a clock timestamp), or None without an end."""
        return None if ends is None else max(0.0, (ends - self._clock.timestamp()) * 1000)

    def _after_failure(
        self,
        err: LlmError,
        attempt: int,
        limits: TaskLimits,
        budget: CallBudget,
        failures: list[LinkFailure],
        at: tuple[str, str],
    ) -> float | None:
        """The wait in ms before a retry of the same link, or None for the next link. Raises the
        error of a stop, and ``llm.budget.spent`` when the budget is spent or ends in the wait."""
        action, wait = self._decide(err, attempt, limits)
        if action == "stop":
            raise err
        if budget.spent() or (action == "retry" and budget.outlasts(wait)):
            raise budget.error([*failures, (*at, err)])
        return wait if action == "retry" else None

    async def _record(
        self,
        base: _Base,
        profile: Profile,
        model: str,
        position: int,
        attempt: int,
        started_at: datetime,
        out: _Outcome | None,
        err: LlmError | None,
    ) -> None:
        if self.ledger is None:
            return
        cost: Decimal | None = None
        if out is not None and self.prices is not None:
            try:
                cost = cost_of(await self.prices(profile.driver, model, started_at), out.usage)
            except Exception as exc:  # noqa: BLE001 - logged; the row has no cost
                self.log.error(
                    "llm price lookup failed; the ledger row has no cost",
                    extra={"driver": profile.driver, "model": model, "error": error_summary(exc)},
                )
        u = out.usage if out is not None else Usage()
        row = LedgerRow(
            started_at=started_at,
            task=base.task,
            modality="chat",
            profile=profile.name,
            driver=profile.driver,
            model=out.model if out is not None else model,
            chain_position=position,
            attempt=attempt,
            status="error" if err is not None else "ok",
            latency_ms=max(0, round((self._clock.timestamp() - started_at.timestamp()) * 1000)),
            request_chars=base.request_chars,
            response_chars=out.response_chars if out is not None else 0,
            input_tokens=u.input_tokens,
            output_tokens=u.output_tokens,
            cache_read_tokens=u.cache_read_tokens,
            cache_write_tokens=u.cache_write_tokens,
            thinking_tokens=u.thinking_tokens,
            cost_usd=cost,
            prompt_name=base.prompt.name if base.prompt is not None else None,
            prompt_hash=base.prompt.hash if base.prompt is not None else None,
            tenant_id=base.opts.tenant,
            actor=base.opts.actor,
            job_id=base.opts.job_id,
            http_status=err.status if err is not None else None,
            error_kind=err.kind if err is not None else None,
            error=error_summary(err) if err is not None else None,
        )
        try:
            await self.ledger.record(row)
        except Exception as exc:  # noqa: BLE001 - the answer stands; a lost row is logged
            self.log.error(
                "llm ledger write failed",
                extra={
                    "task": row.task,
                    "profile": row.profile,
                    "status": row.status,
                    "error": error_summary(exc),
                },
            )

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

    def _prepare(
        self, link: RouteLink, streaming: bool = False
    ) -> tuple[Profile | None, str, Any, LlmError | None]:
        p = self.profiles.get(link.profile)
        if p is None:
            return (
                None,
                link.model or "",
                None,
                LlmError(
                    "config", f'Profile "{link.profile}" is not configured.', profile=link.profile
                ),
            )
        model = link.model or p.default_model
        driver = self._drivers(p).get("chat")
        if streaming and driver is not None and not driver.supports(STREAM):
            driver = None
        if driver is None:
            return (
                p,
                model or "",
                None,
                LlmError(
                    "unsupported",
                    f'Driver "{p.driver}" has no chat support.',
                    profile=p.name,
                    driver=p.driver,
                ),
            )
        if not model:
            return (
                p,
                "",
                None,
                LlmError(
                    "config",
                    f'Profile "{p.name}" has no chat model.',
                    profile=p.name,
                    driver=p.driver,
                ),
            )
        return p, model, driver, None

    def _lease_ms(self, p: Profile) -> int:
        r = self.settings.retry
        return p.timeout_ms * (r.attempts + 1) + r.max_ms * r.attempts + 5_000

    async def _slot(
        self,
        base: _Base,
        p: Profile,
        at: tuple[str, int],
        budget: CallBudget,
        failures: list[LinkFailure],
    ) -> Slot | None:
        """A slot of ``p``, with a wait that ends at the budget. None after a ``capacity`` failure
        of the link. Raises ``llm.budget.spent`` when the budget ends in the wait. A task in
        ``hold`` raises ``llm.capacity.held`` and tries no next link."""
        if not p.max_inflight or self.cap is None:
            return Slot()
        model, position = at
        wait_at = self._clock.now()
        slot = await self.cap.acquire(
            p.name, p.max_inflight, self._lease_ms(p), budget.remaining_ms()
        )
        if slot is not None:
            return slot
        held = base.task in self.settings.hold
        message = f'Profile "{p.name}" stayed at its cap of {p.max_inflight} calls'
        err = LlmError(
            "capacity",
            f'{message}, and task "{base.task}" is in llm.hold.' if held else f"{message}.",
            profile=p.name,
            driver=p.driver,
            model=model,
            code="llm.capacity.held" if held else None,
        )
        await self._record(base, p, model, position, 1, wait_at, None, err)
        if held:
            raise err
        failures.append((p.name, model, err))
        if budget.spent():
            raise budget.error(failures)
        return None

    async def _walk(
        self, base: _Base, run: _Run, check: _Check | None = None
    ) -> tuple[Any, RouteInfo]:
        """Runs a call with no stream through the attempt loop."""
        async with aclosing(self._attempts(base, _steps_of(run), check=check)) as items:
            async for item in items:
                if isinstance(item, _Answer):
                    return item.value, item.route
        raise LlmError("config", f'The attempt loop of task "{base.task}" gave no answer.')

    async def _attempts(
        self,
        base: _Base,
        steps: _Steps,
        *,
        streaming: bool = False,
        check: _Check | None = None,
    ) -> AsyncGenerator[Any]:
        """The one attempt loop of every call. Walks the chain within the limits of the call,
        retries a link or goes to the next one, and writes a ledger row per attempt. Yields the
        stream events of an attempt, then one ``_Answer``. A failure after a text or tool event
        ends the call with that error. ``check`` runs on each outcome; its failure keeps the usage
        of the outcome in the ledger row."""
        limits, budget = self._limits(base.task, base.opts)
        links, source = self._chain(base.task, base.opts)
        failures: list[LinkFailure] = []
        for position, link in enumerate(links):
            p, model, driver, err = self._prepare(link, streaming)
            if err is not None or p is None:
                if p is not None and err is not None:
                    await self._record(
                        base, p, model or "-", position, 1, self._clock.now(), None, err
                    )
                failures.append((link.profile, model, err or LlmError("config", "no profile")))
                continue
            slot = await self._slot(base, p, (model, position), budget, failures)
            if slot is None:
                continue
            try:
                attempt = 1
                while True:
                    if budget.spent():
                        raise budget.error(failures)
                    started_at = self._clock.now()
                    ms = budget.attempt_ms(limits.timeout_ms)
                    ends = None if ms is None else self._clock.timestamp() + ms / 1000
                    facts = {"driver": p.driver, "profile": p.name, "model": model}
                    emitted = False
                    out: _Outcome | None = None
                    raised: Exception | None = None
                    try:
                        api_key = await within(
                            self.api_key_of(p), self._left_ms(ends), self._clock, **facts
                        )
                        a = _Attempt(p, link, model, api_key, position, attempt)
                        async with aclosing(steps(driver, a)) as items:
                            while out is None:
                                item = await within(
                                    _step(items), self._left_ms(ends), self._clock, **facts
                                )
                                if item is None:
                                    raise LlmError(
                                        "malformed",
                                        "The stream ended without a finish event.",
                                        driver=p.driver,
                                        profile=p.name,
                                        model=model,
                                    )
                                if isinstance(item, _Outcome):
                                    out = item
                                    continue
                                emitted = emitted or not isinstance(item, ThinkingDelta)
                                yield item
                        value = out.value if check is None else check(out.value, a)
                    except _AcceptError as exc:
                        raised = exc.raised
                        err = LlmError(
                            "other", str(exc), driver=p.driver, profile=p.name, model=model
                        )
                    except Exception as exc:  # noqa: BLE001 - classified below: retry, next link or raise
                        err = as_llm_error(exc, driver=p.driver, profile=p.name, model=model)
                    else:
                        await self._record(base, p, model, position, attempt, started_at, out, None)
                        yield _Answer(
                            value,
                            RouteInfo(
                                base.task, source, p.name, p.driver, out.model, position, attempt
                            ),
                        )
                        return
                    await self._record(base, p, model, position, attempt, started_at, out, err)
                    if raised is not None:
                        raise raised
                    if emitted:
                        raise err
                    wait = self._after_failure(
                        err, attempt, limits, budget, failures, (p.name, model)
                    )
                    if wait is None:
                        failures.append((p.name, model, err))
                        break
                    await self._sleep(wait / 1000)
                    attempt += 1
            finally:
                await slot.release()
        raise self._chain_failed(base.task, failures)

    def _chat_call(self, req: ChatRequest, a: _Attempt) -> ChatCall:
        flags = set(a.link.flags)
        system, messages, schema = assemble(req)
        thinking = req.thinking
        if "nothink" in flags:
            thinking = "off"
        if "think" in flags:
            thinking = "on"
        no_cache = "nocache" in flags
        if no_cache:
            messages = [
                UserMessage(
                    [
                        replace(p, cache=None) if isinstance(p, TextPart | ImagePart) else p
                        for p in m.content
                    ]
                )
                if isinstance(m, UserMessage) and not isinstance(m.content, str)
                else m
                for m in messages
            ]
        return ChatCall(
            model=a.model,
            messages=messages,
            api_key=a.api_key,
            system=system,
            system_cache=None if no_cache else req.system_cache,
            tools=req.tools,
            tool_choice=req.tool_choice,
            max_tokens=req.max_tokens,
            temperature=None if "notemp" in flags else req.temperature,
            schema=schema,
            schema_mode=("bind" if a.profile.binds_schema and "json" not in flags else "prompt")
            if schema is not None
            else None,
            thinking=thinking,
            effort=req.effort,
            provider_options=req.provider_options,
            profile_options=req.profile_options,
        )

    def _check_chat(
        self, value: tuple[ChatResult, ChatCall], a: _Attempt, accept: Accept | None
    ) -> tuple[ChatResult, Any]:
        """Checks a chat answer: a refusal, a blank answer and a schema answer that is not JSON
        fail, and then ``accept`` decides. Gives the answer and its parsed JSON."""
        result, call = value
        driver, profile, model = a.profile.driver, a.profile.name, a.model
        if result.stop_reason == "refusal":
            raise LlmError(
                "refusal",
                f"The model refused the request: {result.text[:200]}",
                driver=driver,
                profile=profile,
                model=model,
            )
        if not result.text and not result.tool_calls:
            raise LlmError(
                "blank",
                "The model gave a blank answer.",
                driver=driver,
                profile=profile,
                model=model,
            )
        parsed = None
        if call.schema is not None and not result.tool_calls:
            parsed = parse_json_answer(result.text, driver=driver, profile=profile, model=model)
        if accept is not None:
            try:
                reason = accept(result, parsed)
            except Exception as exc:
                raise _AcceptError(exc) from exc
            if isinstance(reason, str):
                why = reason[:200] if reason else "rejected by the answer check"
                raise LlmError(
                    "rejected",
                    f"The answer check rejected the answer: {why}",
                    driver=driver,
                    profile=profile,
                    model=model,
                    code="llm.answer.rejected",
                )
        return result, parsed

    async def chat(
        self, task: str, req: ChatRequest, opts: CallOptions | None = None
    ) -> LlmChatResult:
        """Runs a chat task."""
        opts = opts or CallOptions()
        system, messages, _ = assemble(req)
        base = _Base(task, request_chars(system, messages), opts, req.prompt)

        async def run(driver: ChatDriver, a: _Attempt) -> _Outcome:
            call = self._chat_call(req, a)
            result = await driver.chat(call)
            return _Outcome((result, call), result.usage, result.model, len(result.text))

        def check(value: tuple[ChatResult, ChatCall], a: _Attempt) -> tuple[ChatResult, Any]:
            return self._check_chat(value, a, req.accept)

        (result, parsed), route = await self._walk(base, run, check)
        return LlmChatResult(result, route, parsed)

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
        system, messages, _ = assemble(req)
        base = _Base(task, request_chars(system, messages), opts, req.prompt)

        async def steps(driver: ChatDriver, a: _Attempt) -> AsyncGenerator[Any]:
            call = self._chat_call(req, a)
            async for ev in driver.stream(call):
                if isinstance(ev, Finish):
                    result = ev.result
                    yield _Outcome((result, call), result.usage, result.model, len(result.text))
                    return
                yield ev

        def check(value: tuple[ChatResult, ChatCall], a: _Attempt) -> tuple[ChatResult, Any]:
            return self._check_chat(value, a, None)

        async with aclosing(self._attempts(base, steps, streaming=True, check=check)) as items:
            async for item in items:
                if isinstance(item, _Answer):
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

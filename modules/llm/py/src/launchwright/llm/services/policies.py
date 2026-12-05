"""The decisions of the llm service that a project can replace: the failover after a failed
attempt, the built-in answer check and the walk of the chain links. ``LlmProvider`` provides each
default under its protocol type; a project provider after it in the list provides its own."""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Literal, Protocol

from ..drivers.chat.contract import ChatCall, ChatResult
from ..settings import RetrySettings
from .errors import LlmError, fails_over, retries_same
from .limits import TaskLimits
from .routing import RouteLink, RouteSource

type FailoverAction = tuple[Literal["retry", "next", "stop"], float]
"""``retry`` the same link after the wait in ms, go to the ``next`` link, or ``stop`` and raise."""


@dataclass(frozen=True)
class FailoverInput:
    """A failed attempt. ``attempt`` 1 is the first attempt on the link. ``limits`` are the task
    limits with the call limits over them. ``backoff_ms`` gives the wait before the retry after
    an attempt: the provider wait when given, else the backoff with jitter."""

    err: LlmError
    attempt: int
    limits: TaskLimits
    retry: RetrySettings
    backoff_ms: Callable[[int, int | None], float]


class FailoverPolicy(Protocol):
    """Decides what follows a failed attempt. The budget check of the call runs after it."""

    def __call__(self, inp: FailoverInput, /) -> FailoverAction: ...


def default_failover(inp: FailoverInput) -> FailoverAction:
    """Retries a ``rate_limit``, ``server``, ``network`` or ``timeout`` failure on the same link
    up to the retry count, goes to the next link on any other failure, and stops at an
    ``aborted`` call or a malformed request unless ``on_invalid`` is ``next``. A provider wait
    above ``retry.max_ms`` ends the link."""
    err, limits = inp.err, inp.limits
    if err.kind == "invalid_request" and limits.on_invalid == "next":
        return "next", 0
    if not fails_over(err.kind):
        return "stop", 0
    retries = inp.retry.attempts if limits.attempts is None else limits.attempts
    if retries_same(err.kind) and inp.attempt <= retries:
        if err.retry_after_ms is not None and err.retry_after_ms > inp.retry.max_ms:
            return "next", 0
        return "retry", inp.backoff_ms(inp.attempt, err.retry_after_ms)
    return "next", 0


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


@dataclass(frozen=True)
class AnswerCheckInput:
    result: ChatResult
    call: ChatCall
    driver: str
    profile: str
    model: str


class AnswerCheck(Protocol):
    """The built-in check of a chat answer, before ``accept`` of the request. Raises an
    ``LlmError`` for a failed answer, which the failover policy then sees. Gives the parsed answer
    of a schema request, else None."""

    def __call__(self, inp: AnswerCheckInput, /) -> Any: ...


def default_answer_check(inp: AnswerCheckInput) -> Any:
    """A refusal and a blank answer fail. A required tool choice with no tool call fails: a driver
    can send it as ``auto``. A schema answer with no tool call must parse as JSON."""
    result, driver, profile, model = inp.result, inp.driver, inp.profile, inp.model
    if result.stop_reason == "refusal":
        refused = f"The model refused the request: {result.text[:200]}"
        raise LlmError("refusal", refused, driver=driver, profile=profile, model=model)
    if not result.text and not result.tool_calls:
        blank = "The model gave a blank answer."
        raise LlmError("blank", blank, driver=driver, profile=profile, model=model)
    if inp.call.tool_choice == "required" and not result.tool_calls:
        missing = "The request requires a tool call, and the answer has none."
        raise LlmError("rejected", missing, driver=driver, profile=profile, model=model)
    if inp.call.schema is not None and not result.tool_calls:
        return parse_json_answer(result.text, driver=driver, profile=profile, model=model)
    return None


@dataclass(frozen=True)
class ChainWalkInput:
    """The resolved chain of a call. ``links`` are in chain order."""

    task: str
    source: RouteSource
    links: Sequence[RouteLink]
    tenant: str | None = None
    locale: str | None = None


class ChainWalk(Protocol):
    """The links that a call tries, in the order it tries them. The ledger ``position`` counts
    in this list."""

    def __call__(self, inp: ChainWalkInput, /) -> list[RouteLink]: ...


def default_chain_walk(inp: ChainWalkInput) -> list[RouteLink]:
    """Every link of the chain, in chain order."""
    return list(inp.links)


@dataclass(frozen=True)
class LlmPolicies:
    """The replaceable decisions of ``LlmManager``."""

    failover: FailoverPolicy = default_failover
    answer_check: AnswerCheck = default_answer_check
    chain_walk: ChainWalk = default_chain_walk

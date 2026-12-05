"""The types that the parts of the llm service share: the call options, one attempt, its outcome,
its ledger facts and the route of the link that answered."""

from __future__ import annotations

from collections.abc import AsyncGenerator, Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from ..drivers.chat.contract import StopReason
from .errors import error_summary
from .limits import TaskLimits
from .profiles import Profile
from .prompts import Rendered
from .routing import RouteLink, RouteSource
from .types import Usage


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
class RouteInfo:
    task: str
    source: RouteSource
    profile: str
    driver: str
    model: str
    position: int
    attempt: int


@dataclass
class Outcome:
    value: Any
    usage: Usage
    model: str
    response_chars: int
    stop_reason: StopReason | None = None
    """The stop reason of a chat answer. None for any other value."""


@dataclass
class RowBase:
    """The facts of a call that every ledger row of the call repeats."""

    task: str
    request_chars: int
    opts: CallOptions
    prompt: Rendered | None = None


@dataclass
class AttemptPlace:
    """Where one attempt ran: the profile, the model, the link position and the attempt number."""

    profile: Profile
    model: str
    position: int
    attempt: int


@dataclass
class Attempt:
    profile: Profile
    link: RouteLink
    model: str
    api_key: str | None
    position: int
    attempt: int


@dataclass
class Answer:
    """The value and the route of the link that answered."""

    value: Any
    route: RouteInfo


class AcceptRaised(Exception):
    """The error that an ``accept`` check raised. The attempt loop records the attempt and raises
    ``raised`` unchanged."""

    def __init__(self, raised: Exception) -> None:
        super().__init__(f"The answer check raised: {error_summary(raised)}")
        self.raised = raised


type Run = Callable[[Any, Attempt], Awaitable[Outcome]]
type Steps = Callable[[Any, Attempt], AsyncGenerator[Any]]
"""One attempt: the stream events of the attempt, then one ``Outcome``."""
type Check = Callable[[Any, Attempt], Any]
"""The check of an outcome value: gives the checked value or raises the failure of the attempt."""

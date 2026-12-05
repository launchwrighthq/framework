"""The limits of a task (``limits`` of contracts/llm-routing.schema.json), as in TS ``limits.mts``:
a timeout of each attempt, the retries of one link and a budget of the whole call."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine, Sequence
from dataclasses import dataclass, fields, replace
from typing import Any, Literal

from launchwright.kernel import Clock

from .errors import LlmError

type LinkFailure = tuple[str, str, LlmError]
"""One failed link: the profile, the model and the error."""


@dataclass(frozen=True)
class TaskLimits:
    """The limits of one task. None keeps the profile timeout, ``retry.attempts`` or no budget.

    ``timeout_ms``: the longest time of one attempt; the shorter of it and the profile timeout
    applies. ``attempts``: the retries after the first attempt on one link. ``budget_ms``: the
    longest time of the whole call, across every link, retry and wait. ``on_invalid``: ``stop``
    (None too) ends the call at a 400 or 422; ``next`` tries the next link with no retry.
    ``on_truncated``: ``fail`` (None too) fails an answer that stops at ``max_tokens``;
    ``accept`` sends it to the answer check."""

    timeout_ms: int | None = None
    attempts: int | None = None
    budget_ms: int | None = None
    on_invalid: Literal["stop", "next"] | None = None
    on_truncated: Literal["fail", "accept"] | None = None


def _limit_problem(name: str, value: object) -> str | None:
    """The problem of one call limit, or None for a good value. The same checks as the settings."""
    if name == "on_invalid":
        return None if value in ("stop", "next") else 'is not "stop" or "next"'
    if name == "on_truncated":
        return None if value in ("fail", "accept") else 'is not "fail" or "accept"'
    if not isinstance(value, int) or isinstance(value, bool):
        return "is not an integer"
    low = 0 if name == "attempts" else 1
    return f"is below {low}" if value < low else None


def call_limits(task: TaskLimits, call: TaskLimits | None) -> TaskLimits:
    """The limits of one call: each field that ``call`` sets replaces the field of the task.
    Raises ``llm.request.invalid`` for a bad value, before any link runs."""
    if call is None:
        return task
    set_fields: dict[str, Any] = {}
    for f in fields(call):
        value = getattr(call, f.name)
        if value is None:
            continue
        problem = _limit_problem(f.name, value)
        if problem is not None:
            raise LlmError("invalid_request", f"The call limit {f.name} {problem}: {value!r}.")
        set_fields[f.name] = value
    return replace(task, **set_fields)


def failure_lines(failures: Sequence[LinkFailure]) -> str:
    """The lines of a chain error: one per failed link."""
    return "\n".join(f"{i}: {p}:{m} {e.code} {e.message}" for i, (p, m, e) in enumerate(failures))


class CallBudget:
    """The budget of one call. It starts when the call starts. No ``budget_ms``: no end."""

    def __init__(self, task: str, budget_ms: int | None, now_ms: Callable[[], float]) -> None:
        self.task = task
        self.budget_ms = budget_ms
        self._now_ms = now_ms
        self._ends = None if budget_ms is None else now_ms() + budget_ms

    def remaining_ms(self) -> float | None:
        return None if self._ends is None else max(0.0, self._ends - self._now_ms())

    def spent(self) -> bool:
        """True with less than 1 ms left: no attempt fits in it, and a float clock can land a
        fraction short of the end."""
        left = self.remaining_ms()
        return left is not None and left < 1

    def outlasts(self, ms: float) -> bool:
        """True when a wait of ``ms`` reaches the end of the budget."""
        left = self.remaining_ms()
        return left is not None and ms >= left

    def attempt_ms(self, timeout_ms: int | None) -> float | None:
        """The timeout of the next attempt: the shorter of the task timeout and the budget left."""
        left = self.remaining_ms()
        if left is None:
            return None if timeout_ms is None else float(timeout_ms)
        return left if timeout_ms is None else min(float(timeout_ms), left)

    def error(self, failures: Sequence[LinkFailure]) -> LlmError:
        """The error of a spent budget. It ends the chain: no other link runs."""
        lines = ":\n" + failure_lines(failures) if failures else "."
        err = LlmError(
            "timeout",
            f'Task "{self.task}" spent its budget of {self.budget_ms} ms{lines}',
            code="llm.budget.spent",
        )
        err.__cause__ = failures[-1][2] if failures else None
        return err


async def within[T](
    work: Coroutine[Any, Any, T],
    ms: float | None,
    clock: Clock,
    *,
    driver: str,
    profile: str,
    model: str,
) -> T:
    """Awaits ``work``. When ``ms`` passes on ``clock`` first, cancels it and raises ``timeout``."""
    if ms is None:
        return await work
    job = asyncio.ensure_future(work)
    timer = asyncio.ensure_future(clock.sleep(ms / 1000))
    try:
        await asyncio.wait((job, timer), return_when=asyncio.FIRST_COMPLETED)
    finally:
        timer.cancel()
        if not job.done():
            job.cancel()
    if job.done():
        return job.result()
    await asyncio.gather(job, return_exceptions=True)
    raise LlmError(
        "timeout",
        f"The attempt did not end within {round(ms)} ms, the limit of the task.",
        driver=driver,
        profile=profile,
        model=model,
    )

"""The limits of a task: the attempt timeout, the retries of one link and the budget of the call."""

import asyncio
from collections.abc import Mapping
from typing import Any

import pytest
from launchwright.llm import (
    CallOptions,
    ChatCall,
    ChatRequest,
    ConcurrencyCap,
    DriverFactories,
    FakeChatDriver,
    LlmChatResult,
    LlmError,
    LlmManager,
    MemoryLedger,
    TaskLimits,
    UserMessage,
)
from launchwright.llm.services.limits import CallBudget
from launchwright.testing import FakeClock

ASK = ChatRequest(messages=[UserMessage("Classify this.")])


class Lane:
    """A manager with profiles ``a`` and ``b`` on task ``classify``, a fake clock, fake sleeps.
    With ``full_cap``, profile ``a`` has a cap of 1 call and every slot of it stays taken."""

    def __init__(self, limits: Mapping[str, int], *, full_cap: bool = False) -> None:
        self.clock = FakeClock()
        profile_a: dict[str, Any] = {"driver": "scripted", "defaultModel": "model-a"}
        if full_cap:
            profile_a["maxInflight"] = 1
        self.a = FakeChatDriver("scripted")
        self.b = FakeChatDriver("scripted")
        self.ledger = MemoryLedger()
        self.sleeps: list[float] = []
        fakes = {"a": self.a, "b": self.b}
        self.manager = LlmManager(
            {
                "profiles": {
                    "a": profile_a,
                    "b": {"driver": "scripted", "defaultModel": "model-b"},
                },
                "tasks": {"classify": "a|b"},
                "limits": {"classify": dict(limits)},
            },
            ledger=self.ledger,
            cap=ConcurrencyCap(FullCache(), wait_ms=30_000, poll_ms=100, clock=self.clock)
            if full_cap
            else None,
            sleep=self._sleep,
            rand=lambda: 1.0,
            clock=self.clock,
        )
        self.manager.extend("scripted", DriverFactories(chat=lambda p: fakes[p.name]))

    async def _sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)


class FullCache:
    """A slot cache where another call holds every slot."""

    async def incr(self, key: str, by: int = 1, ttl_ms: int | None = None) -> int | None:
        return 2

    async def delete(self, key: str) -> None:
        return None


async def hang(call: ChatCall) -> Mapping[str, Any]:
    """A reply that never ends."""
    await asyncio.Event().wait()
    return {}


def test_gives_the_shorter_of_the_task_timeout_and_the_budget_left() -> None:
    now = [0.0]
    budget = CallBudget("classify", 1000, lambda: now[0])
    now[0] = 700.0
    assert budget.attempt_ms(500) == 300.0
    assert budget.attempt_ms(200) == 200.0
    assert budget.attempt_ms(None) == 300.0


def test_has_no_end_and_no_spent_state_without_a_budget() -> None:
    budget = CallBudget("classify", None, lambda: 5000.0)
    assert budget.attempt_ms(500) == 500.0
    assert budget.attempt_ms(None) is None
    assert budget.spent() is False
    assert budget.outlasts(60_000) is False


async def test_ends_a_hung_attempt_at_the_task_timeout_and_retries_the_link() -> None:
    lane = Lane({"timeoutMs": 1000})
    lane.a.push(hang)
    pending = asyncio.create_task(lane.manager.chat("classify", ASK))
    await lane.clock.advance(1.0)
    r = await pending
    assert (r.route.profile, r.route.attempt) == ("a", 2)
    assert lane.sleeps == [0.5]
    assert [(row.profile, row.attempt, row.error_kind) for row in lane.ledger.rows] == [
        ("a", 1, "timeout"),
        ("a", 2, None),
    ]


async def test_uses_the_attempts_of_the_task_in_place_of_retry_attempts() -> None:
    lane = Lane({"attempts": 0})
    lane.a.push(LlmError("server", "HTTP 503", status=503, driver="scripted"))
    r = await lane.manager.chat("classify", ASK)
    assert lane.sleeps == []
    assert (r.route.profile, r.route.attempt) == ("b", 1)


async def test_ends_the_whole_chain_with_budget_spent_when_the_budget_runs_out() -> None:
    lane = Lane({"budgetMs": 1500})
    lane.a.push(hang)
    pending = asyncio.create_task(lane.manager.chat("classify", ASK))
    await lane.clock.advance(1.5)
    with pytest.raises(LlmError) as caught:
        await pending
    assert caught.value.code == "llm.budget.spent"
    assert "0: a:model-a llm.timeout" in caught.value.message
    assert isinstance(caught.value.__cause__, LlmError)
    assert caught.value.__cause__.code == "llm.timeout"
    assert lane.b.calls == []


async def test_stops_before_a_retry_wait_that_outlasts_the_budget() -> None:
    lane = Lane({"budgetMs": 1000})
    lane.a.push(
        LlmError("rate_limit", "HTTP 429", status=429, retry_after_ms=2000, driver="scripted")
    )
    with pytest.raises(LlmError) as caught:
        await lane.manager.chat("classify", ASK)
    assert caught.value.code == "llm.budget.spent"
    assert "0: a:model-a llm.rate_limit" in caught.value.message
    assert lane.sleeps == []
    assert lane.b.calls == []


async def test_times_out_a_stream_attempt_and_fails_over_before_the_first_delta() -> None:
    lane = Lane({"timeoutMs": 1000, "attempts": 0})
    lane.a.push(hang)

    async def collect() -> list[Any]:
        return [ev async for ev in lane.manager.stream("classify", ASK)]

    pending = asyncio.create_task(collect())
    await lane.clock.advance(1.0)
    events = await pending
    assert isinstance(events[-1], LlmChatResult)
    assert events[-1].route.profile == "b"


async def test_ends_the_wait_for_a_full_cap_at_the_budget() -> None:
    lane = Lane({"budgetMs": 5000}, full_cap=True)
    pending = asyncio.create_task(lane.manager.chat("classify", ASK))
    await lane.clock.advance(5.0)
    # The cap waits 30 s; the budget of 5 s ends the call first.
    assert pending.done()
    with pytest.raises(LlmError) as caught:
        await pending
    assert caught.value.code == "llm.budget.spent"
    assert "0: a:model-a llm.capacity" in caught.value.message
    assert [(row.profile, row.error_kind) for row in lane.ledger.rows] == [("a", "capacity")]
    assert lane.a.calls == []
    assert lane.b.calls == []


async def test_ends_the_wait_of_a_stream_for_a_full_cap_at_the_budget() -> None:
    lane = Lane({"budgetMs": 5000}, full_cap=True)

    async def collect() -> list[Any]:
        return [ev async for ev in lane.manager.stream("classify", ASK)]

    pending = asyncio.create_task(collect())
    await lane.clock.advance(5.0)
    assert pending.done()
    with pytest.raises(LlmError) as caught:
        await pending
    assert caught.value.code == "llm.budget.spent"
    assert lane.b.calls == []


async def test_ends_the_cap_wait_at_a_budget_between_two_polls() -> None:
    # The cap polls every 0.1 s. A budget of 5.05 s ends between the polls at 5.0 s and 5.1 s.
    lane = Lane({"budgetMs": 5050}, full_cap=True)
    pending = asyncio.create_task(lane.manager.chat("classify", ASK))
    await lane.clock.advance(5.0)
    assert not pending.done()
    await lane.clock.advance(0.06)
    assert pending.done()
    with pytest.raises(LlmError) as caught:
        await pending
    assert caught.value.code == "llm.budget.spent"
    assert lane.b.calls == []


async def test_fails_over_after_the_cap_wait_when_the_budget_is_left() -> None:
    lane = Lane({"budgetMs": 60_000}, full_cap=True)
    pending = asyncio.create_task(lane.manager.chat("classify", ASK))
    await lane.clock.advance(30.0)
    r = await pending
    assert r.route.profile == "b"
    assert [(row.profile, row.error_kind) for row in lane.ledger.rows] == [
        ("a", "capacity"),
        ("b", None),
    ]


async def test_ends_the_call_at_a_call_budget_below_the_task_budget() -> None:
    lane = Lane({"budgetMs": 60_000})
    call = TaskLimits(budget_ms=1500)
    lane.a.push(hang)
    pending = asyncio.create_task(lane.manager.chat("classify", ASK, CallOptions(limits=call)))
    await lane.clock.advance(1.5)
    with pytest.raises(LlmError) as caught:
        await pending
    assert caught.value.code == "llm.budget.spent"
    assert f"spent its budget of {call.budget_ms} ms" in caught.value.message
    assert lane.b.calls == []


async def test_keeps_the_task_value_of_each_limit_that_the_call_leaves_unset() -> None:
    lane = Lane({"attempts": 0})
    lane.a.push(LlmError("server", "HTTP 503", status=503, driver="scripted"))
    opts = CallOptions(limits=TaskLimits(budget_ms=60_000))
    r = await lane.manager.chat("classify", ASK, opts)
    assert lane.sleeps == []
    assert (r.route.profile, r.route.attempt) == ("b", 1)


async def test_replaces_the_attempts_of_the_task_for_one_call() -> None:
    lane = Lane({"attempts": 0})
    lane.a.push(LlmError("server", "HTTP 503", status=503, driver="scripted"))
    r = await lane.manager.chat("classify", ASK, CallOptions(limits=TaskLimits(attempts=1)))
    assert lane.sleeps == [0.5]
    assert (r.route.profile, r.route.attempt) == ("a", 2)


async def test_sends_a_400_to_the_next_link_with_on_invalid_next_on_the_call() -> None:
    lane = Lane({"budgetMs": 60_000})
    lane.a.push(LlmError("invalid_request", "HTTP 400", status=400, driver="scripted"))
    opts = CallOptions(limits=TaskLimits(on_invalid="next"))
    assert (await lane.manager.chat("classify", ASK, opts)).route.profile == "b"


async def test_returns_a_cut_answer_with_on_truncated_accept_on_the_call() -> None:
    lane = Lane({"budgetMs": 60_000})
    lane.a.push({"text": "The first half", "stop_reason": "max_tokens"})
    opts = CallOptions(limits=TaskLimits(on_truncated="accept"))
    r = await lane.manager.chat("classify", ASK, opts)
    assert (r.route.profile, r.text) == ("a", "The first half")


@pytest.mark.parametrize(
    "limits",
    [
        TaskLimits(attempts=-1),
        TaskLimits(attempts=1.5),  # type: ignore[arg-type]
        TaskLimits(timeout_ms=0),
        TaskLimits(budget_ms=-5),
        TaskLimits(on_invalid="skip"),  # type: ignore[arg-type]
        TaskLimits(on_truncated="keep"),  # type: ignore[arg-type]
    ],
)
async def test_refuses_bad_call_limits_before_the_first_link(limits: TaskLimits) -> None:
    lane = Lane({"budgetMs": 60_000})
    with pytest.raises(LlmError) as caught:
        await lane.manager.chat("classify", ASK, CallOptions(limits=limits))
    assert caught.value.code == "llm.request.invalid"
    assert (lane.a.calls, lane.ledger.rows) == ([], [])

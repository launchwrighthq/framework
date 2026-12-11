"""The Python service: chain walk, retry-same versus failover-next, ledger rows, flags, prompts."""

import inspect
import logging
import shutil
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import BootError, Settings, make_container
from launchwright.llm import (
    AnswerSchema,
    CallOptions,
    ChatRequest,
    ChatResult,
    ConcurrencyCap,
    DriverFactories,
    FakeChatDriver,
    Library,
    LlmChatResult,
    LlmError,
    LlmManager,
    LlmProvider,
    MemoryLedger,
    Price,
    TextDelta,
    ToolCall,
    ToolDef,
    Usage,
    UserMessage,
    build_manager,
)
from launchwright.llm.services.model_data import model_data
from launchwright.testing import FakeClock

PROMPTS = Path(__file__).parents[4] / "fixtures" / "prompts"
ASK = ChatRequest(messages=[UserMessage("Summarize this.")])


def http_error(status: int, retry_after_ms: int | None = None) -> LlmError:
    kind: Any = {429: "rate_limit", 401: "auth", 400: "invalid_request"}.get(status, "server")
    return LlmError(
        kind, f"HTTP {status}", status=status, retry_after_ms=retry_after_ms, driver="scripted"
    )


def setup(
    extra: dict[str, Any] | None = None, **deps: Any
) -> tuple[LlmManager, MemoryLedger, list[float], dict[str, FakeChatDriver]]:
    fakes = {
        "a": FakeChatDriver("scripted"),
        "b": FakeChatDriver("scripted"),
        "c": FakeChatDriver("scripted"),
    }
    settings: dict[str, Any] = {
        "profiles": {
            "a": {"driver": "scripted", "defaultModel": "model-a"},
            "b": {"driver": "scripted", "defaultModel": "model-b"},
        },
        "tasks": {"summarize": "a|b"},
        **(extra or {}),
    }
    ledger = MemoryLedger()
    sleeps: list[float] = []

    async def sleep(s: float) -> None:
        sleeps.append(s)

    m = LlmManager(settings, ledger=ledger, sleep=sleep, rand=lambda: 1.0, **deps)
    m.extend(
        "scripted",
        DriverFactories(chat=lambda p: fakes[p.name]),
    )
    return m, ledger, sleeps, fakes


async def test_a_blank_answer_fails_over_and_writes_a_row_for_both() -> None:
    m, ledger, _, fakes = setup()
    fakes["a"].push({"text": ""})
    r = await m.chat("summarize", ASK)
    assert (r.route.profile, r.route.position) == ("b", 1)
    assert [
        (row.profile, row.chain_position, row.status, row.error_kind) for row in ledger.rows
    ] == [
        ("a", 0, "error", "blank"),
        ("b", 1, "ok", None),
    ]


async def test_a_malformed_request_does_not_fail_over_and_is_a_caller_error() -> None:
    m, ledger, _, fakes = setup()
    fakes["a"].push(http_error(400))
    with pytest.raises(LlmError) as caught:
        await m.chat("summarize", ASK)
    assert caught.value.code == "llm.request.invalid"
    assert fakes["b"].calls == []
    assert [(r.status, r.http_status) for r in ledger.rows] == [("error", 400)]


async def test_a_429_retries_the_same_link_after_retry_after() -> None:
    m, ledger, sleeps, fakes = setup()
    fakes["a"].push(http_error(429, 2000))
    r = await m.chat("summarize", ASK)
    assert sleeps == [2.0]
    assert (r.route.profile, r.route.attempt) == ("a", 2)
    assert [(row.attempt, row.status) for row in ledger.rows] == [(1, "error"), (2, "ok")]


async def test_a_5xx_retries_with_backoff_then_fails_over() -> None:
    m, ledger, sleeps, fakes = setup()
    fakes["a"].push(http_error(503), http_error(502), http_error(500))
    r = await m.chat("summarize", ASK)
    assert sleeps == [0.5, 1.0]
    assert r.route.profile == "b"
    assert [f"{row.profile}#{row.attempt}:{row.status}" for row in ledger.rows] == [
        "a#1:error",
        "a#2:error",
        "a#3:error",
        "b#1:ok",
    ]


async def test_a_long_retry_after_and_a_refused_key_fail_over_at_once() -> None:
    m, _, sleeps, fakes = setup(
        {
            "profiles": {k: {"driver": "scripted", "defaultModel": k} for k in "abc"},
            "tasks": {"summarize": "a|b|c"},
        }
    )
    fakes["a"].push(http_error(429, 120_000))
    fakes["b"].push(http_error(401))
    assert (await m.chat("summarize", ASK)).route.profile == "c"
    assert sleeps == []


async def test_all_links_failing_names_each_link() -> None:
    m, _, _, fakes = setup()
    fakes["a"].push(http_error(401))
    fakes["b"].push({"text": "", "stop_reason": "refusal"})
    with pytest.raises(LlmError) as caught:
        await m.chat("summarize", ASK)
    assert caught.value.code == "llm.chain.failed"
    assert "0: a:model-a llm.auth" in caught.value.message
    assert "1: b:model-b llm.refusal" in caught.value.message


async def test_a_schema_answer_that_is_not_json_fails_over() -> None:
    m, _, _, fakes = setup()
    fakes["a"].push({"text": "Sure!"})
    fakes["b"].push({"text": '```json\n{"answer":"Paris"}\n```'})
    from launchwright.llm import AnswerSchema

    r = await m.chat(
        "summarize", ChatRequest(messages=ASK.messages, schema=AnswerSchema({"type": "object"}))
    )
    assert r.json == {"answer": "Paris"}


async def test_a_text_answer_to_a_required_tool_call_fails_over_as_rejected() -> None:
    m, ledger, _, fakes = setup()
    call = ToolCall("t1", "get_weather", {"city": "Paris"})
    fakes["a"].push({"text": "It is sunny."})
    fakes["b"].push({"tool_calls": [call], "stop_reason": "tool_use"})
    tool = ToolDef("get_weather", "The weather of a city.", {"type": "object"})
    r = await m.chat(
        "summarize", ChatRequest(messages=ASK.messages, tools=[tool], tool_choice="required")
    )
    assert (r.route.profile, r.result.tool_calls) == ("b", [call])
    assert [(row.profile, row.status, row.error_kind) for row in ledger.rows] == [
        ("a", "error", "rejected"),
        ("b", "ok", None),
    ]


async def test_flags_keys_and_the_request_chain() -> None:
    async def keys(ref: str) -> str | None:
        return "sk-b" if ref == "B_KEY" else None

    m, ledger, _, fakes = setup(
        {
            "profiles": {
                "a": {"driver": "scripted", "defaultModel": "x", "keyRef": "A_KEY"},
                "b": {"driver": "scripted", "defaultModel": "y", "keyRef": "B_KEY"},
            },
            "tasks": {"summarize": "a|b::nothink,json,notemp"},
        },
        keys=keys,
    )
    from launchwright.llm import AnswerSchema

    await m.chat(
        "summarize",
        ChatRequest(
            messages=ASK.messages, temperature=0.3, schema=AnswerSchema({"type": "object"})
        ),
    )
    call = fakes["b"].calls[0]
    assert (call.api_key, call.thinking, call.schema_mode, call.temperature) == (
        "sk-b",
        "off",
        "prompt",
        None,
    )
    assert ledger.rows[0].error_kind == "config"
    assert "sk-b" not in (ledger.rows[0].error or "")
    r = await m.chat("summarize", ASK, CallOptions(chain="b:other"))
    assert (r.route.model, r.route.source) == ("other", "request")
    with pytest.raises(LlmError) as caught:
        await m.chat("summarize", ASK, CallOptions(chain="b | a"))
    assert caught.value.code == "llm.request.invalid"


async def test_a_prompt_run_records_the_name_hash_cost_and_caller() -> None:
    async def prices(driver: str, model: str, at: Any) -> Price:
        return Price(
            driver, model, at, input_usd_per_mtok=Decimal(2), output_usd_per_mtok=Decimal(10)
        )

    lib = Library(PROMPTS)
    m, ledger, _, fakes = setup({"tasks": {"demo.answer": "a"}}, prompts=lib, prices=prices)
    fakes["a"].push({"text": '{"ok":true}', "usage": Usage(1000, 100)})
    r = await m.run(
        "demo/answer",
        {},
        opts=CallOptions(
            tenant="0190f0f0-0000-7000-8000-000000000001", actor="user:42", job_id="job-9"
        ),
    )
    assert r.json == {"ok": True}
    row = ledger.rows[0]
    assert (row.prompt_name, row.prompt_hash, row.task) == (
        "demo/answer",
        lib.load("demo/answer").hash,
        "demo.answer",
    )
    assert (row.actor, row.job_id, row.cost_usd) == ("user:42", "job-9", Decimal("0.003000000"))


async def test_the_stream_fails_over_before_the_first_delta() -> None:
    m, ledger, _, fakes = setup({"retry": {"attempts": 0}})
    fakes["a"].push(http_error(500))
    items = [i async for i in m.stream("summarize", ASK)]
    assert any(isinstance(i, TextDelta) for i in items)
    last = items[-1]
    assert isinstance(last, LlmChatResult)
    assert last.route.profile == "b"
    assert [r.status for r in ledger.rows] == ["error", "ok"]


async def test_the_ledger_row_takes_its_start_and_latency_from_the_clock() -> None:
    clock = FakeClock("2026-03-04T05:06:07Z")
    m, ledger, _, fakes = setup(clock=clock)

    async def slow(call: Any) -> dict[str, Any]:
        clock.step(0.25)
        return {"text": "done"}

    fakes["a"].push(slow)
    await m.chat("summarize", ASK)
    row = ledger.rows[0]
    assert (row.started_at, row.latency_ms) == (datetime(2026, 3, 4, 5, 6, 7, tzinfo=UTC), 250)


async def test_the_cap_fails_over_with_capacity() -> None:
    import asyncio

    from launchwright.cache import FakeCacheDriver

    cap = ConcurrencyCap(FakeCacheDriver(), wait_ms=40, poll_ms=5)
    m, ledger, _, fakes = setup(
        {
            "profiles": {
                "a": {"driver": "scripted", "defaultModel": "x", "maxInflight": 1},
                "b": {"driver": "scripted", "defaultModel": "y"},
            }
        },
        cap=cap,
    )
    gate = asyncio.Event()

    started = asyncio.Event()

    async def held(call: Any) -> dict[str, Any]:
        started.set()
        await gate.wait()
        return {"text": "first"}

    fakes["a"].push(held)
    first = asyncio.create_task(m.chat("summarize", ASK))
    # The first call holds the only slot of profile a once its driver runs.
    await started.wait()
    assert (await m.chat("summarize", ASK)).route.profile == "b"
    gate.set()
    assert (await first).route.profile == "a"
    assert any(r.error_kind == "capacity" for r in ledger.rows)


def test_gives_every_call_as_a_coroutine_or_an_async_stream() -> None:
    # Sync callers use launchwright.kernel.to_sync: it blocks on a coroutine method and
    # turns an async iterator into an iterator, so llm needs no sync facade of its own.
    calls = ("chat", "prompt", "run", "library", "api_key_of")
    assert [n for n in calls if not inspect.iscoroutinefunction(getattr(LlmManager, n))] == []
    assert inspect.isasyncgenfunction(LlmManager.stream)
    plain = ("extend", "check_drivers", "chat_driver")
    assert [n for n in plain if inspect.iscoroutinefunction(getattr(LlmManager, n))] == []


class _StepClock:
    """A clock that moves only when the cap sleeps between polls."""

    def __init__(self) -> None:
        self.t = 0.0

    def now(self) -> datetime:
        return datetime.fromtimestamp(self.t, UTC)

    def timestamp(self) -> float:
        return self.t

    async def sleep(self, seconds: float) -> None:
        self.t += seconds


async def full(hold: list[str]) -> tuple[LlmManager, MemoryLedger, dict[str, FakeChatDriver]]:
    """Profile a has one slot, and the cache already holds it."""
    from launchwright.cache import FakeCacheDriver

    cache = FakeCacheDriver()
    await cache.incr("llm:inflight:a:0", 1, 60_000)
    cap = ConcurrencyCap(cache, wait_ms=50, poll_ms=10, clock=_StepClock())
    m, ledger, _, fakes = setup(
        {
            "profiles": {
                "a": {"driver": "scripted", "defaultModel": "x", "maxInflight": 1},
                "b": {"driver": "scripted", "defaultModel": "y"},
            },
            "tasks": {"summarize": "a|b", "translate": "a|b"},
            "hold": hold,
        },
        cap=cap,
    )
    return m, ledger, fakes


async def test_a_held_task_raises_capacity_held_and_tries_no_next_link() -> None:
    m, ledger, fakes = await full(["translate"])
    with pytest.raises(LlmError) as caught:
        await m.chat("translate", ASK)
    assert caught.value.code == "llm.capacity.held"
    assert caught.value.kind == "capacity"
    assert caught.value.context["profile"] == "a"
    assert fakes["b"].calls == []
    assert [(r.profile, r.status, r.error_kind) for r in ledger.rows] == [
        ("a", "error", "capacity")
    ]


async def test_a_task_outside_hold_spills_to_the_next_link() -> None:
    m, ledger, _ = await full(["translate"])
    assert (await m.chat("summarize", ASK)).route.profile == "b"
    assert [(r.profile, r.status, r.error_kind) for r in ledger.rows] == [
        ("a", "error", "capacity"),
        ("b", "ok", None),
    ]


async def test_a_held_stream_raises_capacity_held() -> None:
    m, _, fakes = await full(["translate"])
    with pytest.raises(LlmError) as caught:
        async for _ in m.stream("translate", ASK):
            pass
    assert caught.value.code == "llm.capacity.held"
    assert fakes["b"].calls == []


def test_boot_refuses_a_hold_name_that_nothing_routes(tmp_path: Path) -> None:
    def key(settings: dict[str, Any], **deps: Any) -> str | None:
        try:
            LlmManager(settings, **deps).check_drivers()
        except BootError as exc:
            return exc.key
        return None

    profiles = {"a": {"driver": "fake", "defaultModel": "m"}}
    assert key({"profiles": profiles, "tasks": {"s": "a"}, "hold": ["t"]}) == "llm.hold"
    overrides = [{"when": {"locale": "hi"}, "tasks": {"t": "a"}}]
    hold = ["s", "t"]
    assert (
        key({"profiles": profiles, "tasks": {"s": "a"}, "overrides": overrides, "hold": hold})
        is None
    )
    shutil.copytree(PROMPTS / "demo", tmp_path / "demo")
    assert key({"profiles": profiles, "hold": ["demo.answer"]}, prompts=Library(tmp_path)) is None


def test_boot_checks_name_the_key() -> None:
    def key(settings: dict[str, Any], **deps: Any) -> str | None:
        try:
            LlmManager(settings, **deps).check_drivers()
        except BootError as exc:
            return exc.key
        return None

    assert key({"profiles": {"a": {"driver": "nope"}}}) == "llm.profiles.a.driver"
    assert (
        key({"profiles": {"local": {"driver": "openai-compatible", "defaultModel": "m"}}})
        == "llm.profiles.local.baseUrl"
    )
    assert (
        key({"profiles": {"a": {"driver": "fake", "defaultModel": "m", "keyRef": "K"}}})
        == "llm.profiles.a.keyRef"
    )
    assert (
        key({"profiles": {"a": {"driver": "fake", "defaultModel": "m"}}, "tasks": {"s": "a|ghost"}})
        == "llm.tasks.s"
    )
    assert key({"profiles": {"a": {"driver": "fake"}}, "tasks": {"s": "a"}}) == "llm.tasks.s"
    assert (
        key({"profiles": {"a": {"driver": "fake", "defaultModel": "m"}}}, prompts=Library(PROMPTS))
        == "llm.prompts.dir"
    )
    assert (
        key(
            {
                "profiles": {"deepseek": {"driver": "openai-compatible", "defaultModel": "m"}},
                "tasks": {"s": "deepseek"},
            }
        )
        is None
    )


def test_the_provider_fails_boot_without_db_url_and_boots_with_it() -> None:
    with pytest.raises(BootError) as caught:
        make_container(
            [LlmProvider()], {"llm": {"profiles": {"a": {"driver": "fake", "defaultModel": "m"}}}}
        )
    assert caught.value.key == "llm.ledger.enabled"
    with pytest.raises(BootError) as bad:
        make_container(
            [LlmProvider()], {"llm": {"profiles": {"a": {"driver": "fake", "timeoutMs": -1}}}}
        )
    assert (
        bad.value.key == "llm.profiles.a.timeout_ms" or bad.value.key == "llm.profiles.a.timeoutMs"
    )
    m = build_manager(
        Settings(
            {
                "db": {"url": "postgresql://x/y", "tables": {"llm": {"calls": "my_calls"}}},
                "llm": {"profiles": {"a": {"driver": "fake", "defaultModel": "m"}}},
            }
        )
    )
    assert m.ledger is not None
    assert getattr(m.ledger, "table", None) == "my_calls"


def test_the_provider_fails_boot_at_a_bad_effort_and_names_the_task() -> None:
    with pytest.raises(BootError) as caught:
        make_container([LlmProvider()], {"llm": {"effort": {"summarize": "huge"}}})
    assert caught.value.key == "llm.effort.summarize"


async def _priced(driver: str, model: str, at: Any) -> Price:
    return Price(driver, model, at, input_usd_per_mtok=Decimal(2), output_usd_per_mtok=Decimal(10))


async def test_sends_a_rejected_answer_to_the_next_link_with_its_tokens_and_cost() -> None:
    m, ledger, _, fakes = setup(prices=_priced)
    fakes["a"].push({"text": "Too short.", "usage": Usage(1000, 100)})
    seen: list[str] = []

    def accept(result: ChatResult, _json: Any) -> str | None:
        seen.append(result.text)
        return "the answer is too short" if result.text == "Too short." else None

    r = await m.chat("summarize", replace(ASK, accept=accept))
    assert (r.route.profile, r.route.position) == ("b", 1)
    assert seen == ["Too short.", r.text]
    assert len(fakes["a"].calls) == 1
    row = ledger.rows[0]
    assert (row.profile, row.status, row.error_kind) == ("a", "error", "rejected")
    assert (row.input_tokens, row.output_tokens, row.cost_usd) == (
        1000,
        100,
        Decimal("0.003000000"),
    )
    assert row.error == (
        "llm.answer.rejected: The answer check rejected the answer: the answer is too short"
    )


async def test_gives_the_parsed_json_of_a_schema_answer_to_the_answer_check() -> None:
    m, _, _, fakes = setup()
    fakes["a"].push({"text": '{"answer":"Lyon"}'})
    fakes["b"].push({"text": '{"answer":"Paris"}'})
    req = replace(
        ASK,
        schema=AnswerSchema({"type": "object"}),
        accept=lambda _r, json: None if json["answer"] == "Paris" else "",
    )
    assert (await m.chat("summarize", req)).json == {"answer": "Paris"}


async def test_names_the_default_reason_and_cuts_a_long_reason() -> None:
    m, _, _, _ = setup()
    with pytest.raises(LlmError) as caught:
        await m.chat("summarize", replace(ASK, accept=lambda _r, _j: ""))
    assert (caught.value.code, caught.value.kind) == ("llm.chain.failed", "rejected")
    assert (
        "llm.answer.rejected The answer check rejected the answer: rejected by the answer check"
        in caught.value.message
    )
    long = "x" * 300
    with pytest.raises(LlmError) as cut:
        await setup()[0].chat("summarize", replace(ASK, accept=lambda _r, _j: long))
    assert f"rejected the answer: {long[:200]}\n" in cut.value.message


async def test_ends_the_call_with_the_error_that_the_answer_check_raises() -> None:
    m, ledger, _, fakes = setup()
    boom = ValueError("the check broke")

    def accept(_r: ChatResult, _j: Any) -> str | None:
        raise boom

    with pytest.raises(ValueError, match="the check broke") as caught:
        await m.chat("summarize", replace(ASK, accept=accept))
    assert caught.value is boom
    assert fakes["b"].calls == []
    assert [(row.profile, row.error_kind) for row in ledger.rows] == [("a", "other")]


async def test_records_the_tokens_of_a_refused_answer() -> None:
    m, ledger, _, fakes = setup()
    fakes["a"].push({"text": "No.", "stop_reason": "refusal", "usage": Usage(1000, 100)})
    await m.chat("summarize", ASK)
    row = ledger.rows[0]
    assert (row.error_kind, row.input_tokens, row.output_tokens) == ("refusal", 1000, 100)


CUT = {"text": "The first half", "stop_reason": "max_tokens", "usage": Usage(1000, 100)}


async def test_sends_a_cut_chat_answer_to_the_next_link_with_its_tokens_and_cost() -> None:
    m, ledger, _, fakes = setup(prices=_priced)
    fakes["a"].push(CUT)
    r = await m.chat("summarize", ASK)
    assert (r.route.profile, r.route.position) == ("b", 1)
    assert len(fakes["a"].calls) == 1
    row = ledger.rows[0]
    assert (row.profile, row.status, row.error_kind, row.stop_reason) == (
        "a",
        "error",
        "truncated",
        "max_tokens",
    )
    assert (row.input_tokens, row.output_tokens, row.cost_usd) == (
        1000,
        100,
        Decimal("0.003000000"),
    )
    assert row.error == "llm.truncated: The answer stopped at the max_tokens limit."


async def test_sends_an_empty_cut_streamed_answer_to_the_next_link() -> None:
    m, ledger, _, fakes = setup()
    fakes["a"].push({"text": "", "stop_reason": "max_tokens"})
    items = [i async for i in m.stream("summarize", ASK)]
    final = items[-1]
    assert isinstance(final, LlmChatResult)
    assert final.route.profile == "b"
    assert [(row.profile, row.error_kind, row.stop_reason) for row in ledger.rows] == [
        ("a", "truncated", "max_tokens"),
        ("b", None, "end"),
    ]


async def test_fails_an_empty_cut_answer_as_truncated_and_not_blank() -> None:
    m, ledger, _, fakes = setup()
    fakes["a"].push({"text": "", "stop_reason": "max_tokens"})
    await m.chat("summarize", ASK)
    assert ledger.rows[0].error_kind == "truncated"


async def test_ends_a_cut_stream_after_its_text_with_truncated() -> None:
    m, ledger, _, fakes = setup()
    fakes["a"].push(CUT)
    seen: list[Any] = []

    async def read() -> None:
        async for item in m.stream("summarize", ASK):
            seen.append(item)

    with pytest.raises(LlmError) as caught:
        await read()
    assert caught.value.code == "llm.truncated"
    assert "".join(i.delta for i in seen if isinstance(i, TextDelta)) == "The first half"
    assert fakes["b"].calls == []
    assert [(row.error_kind, row.stop_reason) for row in ledger.rows] == [
        ("truncated", "max_tokens")
    ]


async def test_returns_a_cut_chat_answer_with_on_truncated_accept() -> None:
    m, ledger, _, fakes = setup({"limits": {"summarize": {"onTruncated": "accept"}}})
    fakes["a"].push(CUT)
    r = await m.chat("summarize", ASK)
    assert (r.route.profile, r.text, r.result.stop_reason) == (
        "a",
        "The first half",
        "max_tokens",
    )
    assert [(row.status, row.stop_reason) for row in ledger.rows] == [("ok", "max_tokens")]


async def test_returns_a_cut_streamed_answer_with_on_truncated_accept() -> None:
    m, ledger, _, fakes = setup({"limits": {"summarize": {"onTruncated": "accept"}}})
    fakes["a"].push(CUT)
    final = [i async for i in m.stream("summarize", ASK)][-1]
    assert isinstance(final, LlmChatResult)
    assert (final.route.profile, final.text) == ("a", "The first half")
    assert [(row.status, row.stop_reason) for row in ledger.rows] == [("ok", "max_tokens")]


async def test_sends_an_accepted_empty_cut_answer_to_the_answer_check() -> None:
    m, ledger, _, fakes = setup({"limits": {"summarize": {"onTruncated": "accept"}}})
    fakes["a"].push({"text": "", "stop_reason": "max_tokens"})
    await m.chat("summarize", ASK)
    assert ledger.rows[0].error_kind == "blank"


async def test_sends_the_effort_of_the_task_to_every_link() -> None:
    m, _, _, fakes = setup({"effort": {"summarize": "low"}})
    fakes["a"].push({"text": ""})
    await m.chat("summarize", ASK)
    assert [fakes[n].calls[0].effort for n in "ab"] == ["low", "low"]


async def test_sends_the_effort_of_the_task_on_a_stream() -> None:
    m, _, _, fakes = setup({"effort": {"summarize": "xhigh"}})
    _ = [i async for i in m.stream("summarize", ASK)]
    assert fakes["a"].calls[0].effort == "xhigh"


async def test_sends_the_effort_of_the_request_over_the_task_effort() -> None:
    m, _, _, fakes = setup({"effort": {"summarize": "low"}})
    await m.chat("summarize", replace(ASK, effort="max"))
    assert fakes["a"].calls[0].effort == "max"


async def test_sends_no_effort_for_a_task_with_no_entry() -> None:
    m, _, _, fakes = setup({"effort": {"other": "low"}})
    await m.chat("summarize", ASK)
    assert fakes["a"].calls[0].effort is None


async def test_keeps_the_stop_reason_of_a_refused_answer_on_its_error_row() -> None:
    m, ledger, _, fakes = setup()
    fakes["a"].push({"text": "No.", "stop_reason": "refusal"})
    await m.chat("summarize", ASK)
    assert [(row.profile, row.error_kind, row.stop_reason) for row in ledger.rows] == [
        ("a", "refusal", "refusal"),
        ("b", None, "end"),
    ]


async def test_refuses_a_stream_request_with_an_answer_check() -> None:
    m, ledger, _, fakes = setup()
    with pytest.raises(LlmError) as caught:
        async for _ in m.stream("summarize", replace(ASK, accept=lambda _r, _j: None)):
            pass
    assert caught.value.code == "llm.request.invalid"
    assert (fakes["a"].calls, ledger.rows) == ([], [])


async def test_sends_a_400_to_the_next_link_with_on_invalid_next() -> None:
    m, ledger, _, fakes = setup({"limits": {"summarize": {"onInvalid": "next"}}})
    fakes["a"].push(http_error(400))
    r = await m.chat("summarize", ASK)
    assert r.route.profile == "b"
    assert len(fakes["a"].calls) == 1
    assert [(row.profile, row.http_status, row.error_kind) for row in ledger.rows] == [
        ("a", 400, "invalid_request"),
        ("b", None, None),
    ]


async def test_stops_at_a_400_with_on_invalid_stop() -> None:
    m, _, _, fakes = setup({"limits": {"summarize": {"onInvalid": "stop"}}})
    fakes["a"].push(http_error(400))
    with pytest.raises(LlmError) as caught:
        await m.chat("summarize", ASK)
    assert caught.value.code == "llm.request.invalid"
    assert fakes["b"].calls == []


async def test_still_stops_on_a_request_chain_with_an_unknown_profile() -> None:
    m, _, _, fakes = setup({"limits": {"summarize": {"onInvalid": "next"}}})
    with pytest.raises(LlmError) as caught:
        await m.chat("summarize", ASK, CallOptions(chain="ghost|b"))
    assert caught.value.code == "llm.request.invalid"
    assert fakes["b"].calls == []


async def test_gives_each_profile_of_one_chain_its_own_profile_options() -> None:
    from launchwright.llm import OMIT, DriverProfile
    from launchwright.llm.services.types import merged_options, without_omit

    m, _, _, fakes = setup()
    fakes["a"].push({"text": ""})
    options = {"a": {"top_k": 1, "seed": OMIT}, "b": {"top_k": 2}}
    await m.chat(
        "summarize",
        ChatRequest(
            messages=ASK.messages,
            provider_options={"scripted": {"seed": 7}},
            profile_options=options,
        ),
    )
    bodies = {
        name: without_omit(
            merged_options(
                DriverProfile(name),
                fake.calls[0].provider_options,
                "scripted",
                fake.calls[0].profile_options,
            )
        )
        for name, fake in fakes.items()
        if fake.calls
    }
    assert bodies == {"a": {"top_k": 1}, "b": {"seed": 7, "top_k": 2}}


async def test_counts_only_the_text_parts_of_a_tool_result() -> None:
    from launchwright.llm import ImagePart, TextPart, ToolMessage

    m, ledger, _, _ = setup()
    parts = [TextPart("Shot taken."), ImagePart("image/png", "aGk="), TextPart("Done.")]
    await m.chat(
        "summarize",
        ChatRequest(messages=[*ASK.messages, ToolMessage("t1", "screenshot", parts)]),
    )
    text = "Summarize this." + "Shot taken.\n\nDone."
    assert ledger.rows[0].request_chars == len(text)


USAGE = Usage(input_tokens=1000, output_tokens=200)


def _cost(input_rate: float, output_rate: float) -> Decimal:
    usd = Decimal(str(input_rate)) * 1000 + Decimal(str(output_rate)) * 200
    return (usd / 1_000_000).quantize(Decimal("0.000000001"))


async def test_prices_a_row_from_the_config_rates_when_no_price_table_is_bound() -> None:
    rate = {"driver": "scripted", "model": "model-a", "inputPerMTok": 2, "outputPerMTok": 10}
    m, ledger, _, fakes = setup({"prices": {"rates": [rate]}})
    fakes["a"].push({"text": "ok", "usage": USAGE})
    await m.chat("summarize", ASK)
    assert ledger.rows[0].cost_usd == _cost(2, 10)


async def test_prices_a_row_from_the_known_rates_of_the_model_file() -> None:
    known = next(r for r in model_data().rates if r.model == "claude-opus-5-5")
    profiles = {"a": {"driver": "anthropic", "defaultModel": f"{known.model}-20260101"}}
    m, ledger, _, fakes = setup({"profiles": profiles, "tasks": {"summarize": "a"}})
    m.extend("anthropic", DriverFactories(chat=lambda p: fakes["a"]))
    fakes["a"].push({"text": "ok", "usage": USAGE})
    await m.chat("summarize", ASK)
    assert known.input_per_m_tok is not None
    assert known.output_per_m_tok is not None
    assert ledger.rows[0].cost_usd == _cost(known.input_per_m_tok, known.output_per_m_tok)


async def test_logs_one_warning_for_a_model_that_has_no_price_in_any_source(
    caplog: pytest.LogCaptureFixture,
) -> None:
    m, ledger, _, _ = setup()
    with caplog.at_level(logging.WARNING, logger="launchwright.llm"):
        await m.chat("summarize", ASK)
        await m.chat("summarize", ASK)
    assert [row.cost_usd for row in ledger.rows] == [None, None]
    assert [r.getMessage() for r in caplog.records] == [
        "llm model has no price; its ledger rows have no cost"
    ]


async def test_logs_no_price_warning_for_a_model_of_the_fake_driver(
    caplog: pytest.LogCaptureFixture,
) -> None:
    profiles = {"a": {"driver": "fake", "defaultModel": "fake-small"}}
    m, _, _, _ = setup({"profiles": profiles, "tasks": {"summarize": "a"}})
    with caplog.at_level(logging.WARNING, logger="launchwright.llm"):
        await m.chat("summarize", ASK)
    assert [r.getMessage() for r in caplog.records] == []


async def test_sends_max_tokens_default_and_warns_once_on_a_model_that_always_thinks(
    caplog: pytest.LogCaptureFixture,
) -> None:
    cfg = {
        "maxTokensDefault": 8000,
        "profiles": {"a": {"driver": "scripted", "defaultModel": "claude-opus-5-5"}},
        "tasks": {"summarize": "a"},
    }
    m, _, _, fakes = setup(cfg)
    with caplog.at_level(logging.WARNING, logger="launchwright.llm"):
        await m.chat("summarize", ASK)
        await m.chat("summarize", replace(ASK, max_tokens=300))
        await m.chat("summarize", ASK)
    assert [c.max_tokens for c in fakes["a"].calls] == [8000, 300, 8000]
    warned = [r for r in caplog.records if "maxTokens" in r.getMessage()]
    assert [(r.task, r.model, r.max_tokens) for r in warned] == [  # type: ignore[attr-defined]
        ("summarize", "claude-opus-5-5", 8000)
    ]

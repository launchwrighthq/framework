"""The anthropic driver: tool results with parts, thinking blocks, the request fields per model,
the native content of the next turn and the options per profile."""

import json
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import pytest
from launchwright.llm import AnthropicChatDriver, DriverProfile, LlmError
from launchwright.llm.drivers.chat.anthropic import BLOCK_BINDING_BETA, build_anthropic_params
from launchwright.llm.drivers.chat.contract import (
    AssistantMessage,
    ChatCall,
    ChatResult,
    Finish,
    ImagePart,
    NativeContent,
    TextPart,
    ThinkingBlock,
    ToolCall,
    ToolDef,
    ToolMessage,
    UserMessage,
    assistant_message,
)
from launchwright.llm.services.types import OMIT
from launchwright.llm.testing import Replay, load_exchanges, recorded_profile, replay

FIXTURES = Path(__file__).parents[5] / "fixtures"
HTTP = FIXTURES / "http"
NATIVE = HTTP / "anthropic-native-py-interleaved.json"
CITATIONS = HTTP / "anthropic-native-py-citations.json"
# The TS driver test reads the same file.
SERVER_TOOL = HTTP / "anthropic-native-server-tool.json"
REQUEST_CASES: list[dict[str, Any]] = json.loads(
    (FIXTURES / "anthropic-request-cases.json").read_text()
)["cases"]
WEATHER = ToolDef("get_weather", "The weather of a city.", {"type": "object", "properties": {}})
PNG = "iVBORw0KGgo="
TEXT = {"type": "text", "text": "Page."}
IMAGE = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": PNG}}
# The hand-written cases with a redacted block: no live answer returned one to record.
THINKING = [
    ThinkingBlock("anthropic", "The user wants the weather.", "EqQBCkgIARABGAIiQL"),
    ThinkingBlock("anthropic", redacted="EmwKAhgBEgy3va3pzix"),
]


def _recorded(name: str) -> Any:
    exchanges = json.loads((HTTP / "anthropic.json").read_text())
    return next(e["response"] for e in exchanges if e["name"] == name)


def _streamed_thought(sse: str) -> ThinkingBlock:
    """The thinking and signature deltas of a recorded event stream, joined."""
    deltas = [
        json.loads(line.removeprefix("data:")).get("delta", {})
        for line in sse.split("\n")
        if line.startswith("data:")
    ]
    text = "".join(d["thinking"] for d in deltas if d.get("type") == "thinking_delta")
    signature = "".join(d["signature"] for d in deltas if d.get("type") == "signature_delta")
    return ThinkingBlock("anthropic", text, signature)


def _call(*messages: Any, **extra: Any) -> ChatCall:
    return ChatCall(model="m", api_key="sk-secret", messages=list(messages), **extra)


def _driver() -> AnthropicChatDriver:
    return AnthropicChatDriver(recorded_profile("anthropic", HTTP / "anthropic.json"))


def _shot(tool_call_id: str, *, is_error: bool) -> ToolMessage:
    return ToolMessage(
        tool_call_id, "shot", [TextPart("Page."), ImagePart("image/png", PNG)], is_error=is_error
    )


def test_sends_a_tool_result_with_text_and_image_parts_inside_the_block() -> None:
    params = build_anthropic_params(
        _call(UserMessage("Look."), _shot("t1", is_error=False)), DriverProfile("p")
    )
    assert params["messages"][1] == {
        "role": "user",
        "content": [{"type": "tool_result", "tool_use_id": "t1", "content": [TEXT, IMAGE]}],
    }


def test_moves_the_images_of_an_error_tool_result_after_the_run_of_results() -> None:
    params = build_anthropic_params(
        _call(UserMessage("Look."), _shot("t1", is_error=True), ToolMessage("t2", "f", "done")),
        DriverProfile("p"),
    )
    assert params["messages"][1] == {
        "role": "user",
        "content": [
            {"type": "tool_result", "tool_use_id": "t1", "content": [TEXT], "is_error": True},
            {"type": "tool_result", "tool_use_id": "t2", "content": "done"},
            IMAGE,
        ],
    }


def test_keeps_a_text_tool_result_as_a_string_with_no_error_flag() -> None:
    params = build_anthropic_params(
        _call(UserMessage("Go."), ToolMessage("t1", "f", "done")), DriverProfile("p")
    )
    assert params["messages"][1]["content"] == [
        {"type": "tool_result", "tool_use_id": "t1", "content": "done"}
    ]


def test_counts_a_cache_mark_in_a_tool_result_as_a_breakpoint() -> None:
    parts = [TextPart(f"p{i}", cache="5m") for i in range(5)]
    with pytest.raises(LlmError) as err:
        build_anthropic_params(
            _call(UserMessage("Go."), ToolMessage("t1", "f", parts)), DriverProfile("p")
        )
    assert err.value.kind == "invalid_request"


async def test_parses_the_signed_thinking_block_of_a_recorded_answer() -> None:
    r = await _driver().chat(_call(UserMessage("[case:thinking] Weather in Paris?")))
    content = _recorded("thinking")["json"]["content"]
    thought = next(b for b in content if b["type"] == "thinking")
    use = next(b for b in content if b["type"] == "tool_use")
    assert r.thinking == [ThinkingBlock("anthropic", thought["thinking"], thought["signature"])]
    assert r.tool_calls == [ToolCall(use["id"], use["name"], use["input"])]


async def test_streams_a_recorded_thinking_block_with_its_joined_signature() -> None:
    events = [
        e async for e in _driver().stream(_call(UserMessage("[case:stream-thinking] Weather?")))
    ]
    last = events[-1]
    assert isinstance(last, Finish)
    assert last.result.thinking == [_streamed_thought(_recorded("stream-thinking")["sse"])]


async def test_parses_signed_and_redacted_thinking_blocks_of_an_answer() -> None:
    r = await _driver().chat(_call(UserMessage("[case:redacted-thinking] Weather in Paris?")))
    assert r.thinking == THINKING
    assert r.text == "I will look that up."
    assert [c.name for c in r.tool_calls] == ["get_weather"]


async def test_streams_signed_and_redacted_thinking_blocks_in_order() -> None:
    events = [
        e
        async for e in _driver().stream(
            _call(UserMessage("[case:stream-redacted-thinking] Weather?"))
        )
    ]
    last = events[-1]
    assert isinstance(last, Finish)
    assert last.result.thinking == THINKING


async def test_sends_the_thinking_blocks_first_in_the_next_turn() -> None:
    r = await _driver().chat(_call(UserMessage("[case:redacted-thinking] Weather in Paris?")))
    params = build_anthropic_params(
        _call(
            UserMessage("Weather in Paris?"),
            replace(assistant_message(r), native=None),
            ToolMessage("toolu_thinking1", "get_weather", "18 C"),
        ),
        DriverProfile("p"),
    )
    assert params["messages"][1]["content"] == [
        {
            "type": "thinking",
            "thinking": "The user wants the weather.",
            "signature": "EqQBCkgIARABGAIiQL",
        },
        {"type": "redacted_thinking", "data": "EmwKAhgBEgy3va3pzix"},
        {"type": "text", "text": "I will look that up."},
        {
            "type": "tool_use",
            "id": "toolu_thinking1",
            "name": "get_weather",
            "input": {"city": "Paris"},
        },
    ]


def test_drops_the_thinking_blocks_of_another_driver() -> None:
    params = build_anthropic_params(
        _call(
            UserMessage("Hi."),
            AssistantMessage("Hello.", thinking=[ThinkingBlock("gemini", "x", "sig")]),
        ),
        DriverProfile("p"),
    )
    assert params["messages"][1]["content"] == [{"type": "text", "text": "Hello."}]


def test_merges_the_options_of_its_profile_last_and_removes_omit() -> None:
    profile = DriverProfile(
        "main", provider_options={"anthropic": {"top_k": 5, "service_tier": "x"}}
    )
    params = build_anthropic_params(
        _call(
            UserMessage("Hi."),
            provider_options={"anthropic": {"top_k": 7}},
            profile_options={
                "main": {"service_tier": OMIT, "max_tokens": 99},
                "other": {"top_k": 1},
            },
        ),
        profile,
    )
    assert params["top_k"] == 7
    assert params["max_tokens"] == 99
    assert "service_tier" not in params


def _request_fields(case: dict[str, Any]) -> dict[str, Any]:
    params = build_anthropic_params(
        ChatCall(
            model=case["model"],
            messages=[UserMessage("Weather in Paris?")],
            tools=[WEATHER],
            thinking=case["thinking"],
            tool_choice=case["toolChoice"],
            effort=case.get("effort"),
        ),
        DriverProfile(
            "p",
            always_thinks=case["alwaysThinks"],
            no_forced_tool=case.get("noForcedTool"),
            no_disabled_thinking=case.get("noDisabledThinking"),
        ),
    )
    return {k: params[k] for k in ("thinking", "tool_choice") if k in params}


def test_sends_the_thinking_and_tool_choice_fields_that_each_model_and_flag_accepts() -> None:
    # The table has more rows than a parametrize may hold, so one test checks every row.
    failed = []
    for case in REQUEST_CASES:
        expected = {"thinking": case["thinkingField"], "tool_choice": case["toolChoiceField"]}
        want = {k: v for k, v in expected.items() if v is not None}
        if (got := _request_fields(case)) != want:
            failed.append((case, got))
    assert failed == []


def _native_driver(fixture: Path = NATIVE) -> tuple[AnthropicChatDriver, Replay]:
    r = replay(load_exchanges(fixture))
    profile = DriverProfile("p", transport=r.transport, sdk_transport=r.sdk_transport)
    return AnthropicChatDriver(profile), r


def _recorded_native() -> list[Any]:
    chat = next(e for e in load_exchanges(NATIVE) if "json" in e["response"])
    return list(chat["response"]["json"]["content"])


def _next_turn(ask: str, first: ChatResult) -> ChatCall:
    return _call(
        UserMessage(ask),
        assistant_message(first),
        ToolMessage("toolu_native1", "get_weather", "18 C"),
        tools=[WEATHER],
    )


async def test_keeps_the_native_blocks_of_a_chat_answer_in_order_with_untrimmed_text() -> None:
    driver, _ = _native_driver()
    r = await driver.chat(_call(UserMessage("[case:native-interleaved] Weather?"), tools=[WEATHER]))
    assert r.native == NativeContent("anthropic", _recorded_native())
    assert r.text == "Let me look that up."


async def test_replays_the_native_blocks_of_a_chat_answer_in_the_next_request() -> None:
    driver, r = _native_driver()
    ask = "[case:native-interleaved] Weather?"
    first = await driver.chat(_call(UserMessage(ask), tools=[WEATHER]))
    await driver.chat(_next_turn(ask, first))
    assert r.requests[-1].json["messages"][1] == {
        "role": "assistant",
        "content": _recorded_native(),
    }


async def test_sends_the_block_binding_beta_header_when_the_profile_binds_thinking_blocks() -> None:
    r = replay(load_exchanges(NATIVE))
    binding = {"type": "adaptive", "block_binding": {"prefix_mismatch_behavior": "error"}}
    profile = DriverProfile(
        "p",
        transport=r.transport,
        sdk_transport=r.sdk_transport,
        provider_options={"anthropic": {"thinking": binding}},
    )
    await AnthropicChatDriver(profile).chat(
        _call(UserMessage("[case:native-interleaved] Weather?"), tools=[WEATHER])
    )
    assert r.requests[0].headers["anthropic-beta"] == BLOCK_BINDING_BETA
    assert r.requests[0].json["thinking"] == binding


async def test_sends_no_beta_header_without_a_block_binding() -> None:
    driver, r = _native_driver()
    await driver.chat(
        _call(UserMessage("[case:native-interleaved] Weather?"), tools=[WEATHER], thinking="on")
    )
    assert "anthropic-beta" not in r.requests[0].headers


async def test_replays_the_native_blocks_of_a_streamed_answer_in_the_next_request() -> None:
    driver, r = _native_driver()
    ask = "[case:stream-native-interleaved] Weather?"
    events = [e async for e in driver.stream(_call(UserMessage(ask), tools=[WEATHER]))]
    last = events[-1]
    assert isinstance(last, Finish)
    assert last.result.native == NativeContent("anthropic", _recorded_native())
    assert last.result.thinking == [
        ThinkingBlock("anthropic", "The user wants the forecast.\n\n", "EqQBNativeSigA"),
        ThinkingBlock("anthropic", "Now I call the tool.", "EqQBNativeSigB"),
    ]
    _ = [e async for e in driver.stream(_next_turn(ask, last.result))]
    assert r.requests[-1].json["messages"][1] == {
        "role": "assistant",
        "content": _recorded_native(),
    }


@pytest.mark.parametrize("streamed", [False, True], ids=["chat", "stream"])
async def test_keeps_the_input_of_a_server_tool_block_and_the_1_hour_cache_tokens(
    streamed: bool,
) -> None:
    exchanges = load_exchanges(SERVER_TOOL)
    answer = next(e for e in exchanges if "json" in e["response"])["response"]["json"]
    driver, _ = _native_driver(SERVER_TOOL)
    if streamed:
        events = [e async for e in driver.stream(_call(UserMessage("[case:stream-server-tool]")))]
        last = events[-1]
        assert isinstance(last, Finish)
        result = last.result
    else:
        result = await driver.chat(_call(UserMessage("[case:server-tool]")))
    assert result.native == NativeContent("anthropic", answer["content"])
    usage = answer["usage"]
    assert (result.usage.cache_write_tokens, result.usage.cache_write_1h_tokens) == (
        usage["cache_creation_input_tokens"],
        usage["cache_creation"]["ephemeral_1h_input_tokens"],
    )


def test_rebuilds_an_assistant_message_whose_native_content_is_of_another_driver() -> None:
    native = NativeContent("gemini", [{"type": "text", "text": " raw "}])
    params = build_anthropic_params(
        _call(UserMessage("Hi."), AssistantMessage("Hello.", native=native)), DriverProfile("p")
    )
    assert params["messages"][1]["content"] == [{"type": "text", "text": "Hello."}]


@pytest.mark.parametrize("streamed", [False, True], ids=["chat", "stream"])
async def test_keeps_the_replayed_tool_input_when_the_caller_edits_the_arguments(
    streamed: bool,
) -> None:
    driver, r = _native_driver()
    ask = f"[case:{'stream-' if streamed else ''}native-interleaved] Weather?"
    if streamed:
        last = [e async for e in driver.stream(_call(UserMessage(ask), tools=[WEATHER]))][-1]
        assert isinstance(last, Finish)
        first = last.result
    else:
        first = await driver.chat(_call(UserMessage(ask), tools=[WEATHER]))
    cast(dict[str, Any], first.tool_calls[0].arguments)["city"] = "Lyon"
    await driver.chat(_next_turn("[case:native-interleaved] Weather?", first))
    assert r.requests[-1].json["messages"][1]["content"][3]["input"] == {"city": "Paris"}


async def test_joins_a_streamed_citation_into_the_native_text_block() -> None:
    sse = load_exchanges(CITATIONS)[0]["response"]["sse"]
    deltas = [
        json.loads(line.removeprefix("data:")).get("delta", {})
        for line in sse.split("\n")
        if line.startswith("data:")
    ]
    citation = next(d["citation"] for d in deltas if d.get("type") == "citations_delta")
    driver, _ = _native_driver(CITATIONS)
    events = [e async for e in driver.stream(_call(UserMessage("[case:stream-native-citations]")))]
    last = events[-1]
    assert isinstance(last, Finish)
    assert last.result.native == NativeContent(
        "anthropic", [{"type": "text", "text": "It is 18 C in Paris.", "citations": [citation]}]
    )

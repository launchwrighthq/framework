"""The anthropic driver: tool results with parts, thinking blocks and the options per profile."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.llm import AnthropicChatDriver, DriverProfile, LlmError
from launchwright.llm.drivers.chat.anthropic import build_anthropic_params
from launchwright.llm.drivers.chat.contract import (
    AssistantMessage,
    ChatCall,
    Finish,
    ImagePart,
    TextPart,
    ThinkingBlock,
    ToolCall,
    ToolMessage,
    UserMessage,
    assistant_message,
)
from launchwright.llm.services.types import OMIT
from launchwright.llm.testing import recorded_profile

HTTP = Path(__file__).parents[5] / "fixtures" / "http"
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
            assistant_message(r),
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

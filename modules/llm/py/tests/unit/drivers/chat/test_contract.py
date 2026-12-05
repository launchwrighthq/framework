"""The chat contract helpers: the next assistant turn and the parts of a tool result."""

from dataclasses import dataclass

import pytest
from launchwright.llm import LlmError, Usage
from launchwright.llm.drivers.chat.contract import (
    VISION,
    AssistantMessage,
    ChatCall,
    ChatResult,
    ImagePart,
    NativeContent,
    TextPart,
    ThinkingBlock,
    ToolCall,
    ToolMessage,
    UserMessage,
    assistant_message,
    refuse_tool_images,
    tool_images,
    tool_text,
)

BLOCK = ThinkingBlock("anthropic", "Plan.", "sig")


def _result() -> ChatResult:
    return ChatResult(
        "Calling.", [ToolCall("t1", "f", {"a": 1})], "tool_use", Usage(1, 1), "m", thinking=[BLOCK]
    )


def test_builds_the_next_assistant_turn_from_a_result() -> None:
    assert assistant_message(_result()) == AssistantMessage(
        "Calling.", [ToolCall("t1", "f", {"a": 1})], [BLOCK]
    )


def test_builds_the_next_assistant_turn_from_a_manager_result() -> None:
    @dataclass
    class Wrapped:
        result: ChatResult

    assert assistant_message(Wrapped(_result())).thinking == [BLOCK]


def test_copies_the_native_content_of_a_result_into_the_next_turn() -> None:
    native = NativeContent("anthropic", [{"type": "text", "text": " Calling. "}])
    r = ChatResult("Calling.", [], "end", Usage(1, 1), "m", native=native)
    assert assistant_message(r).native == native
    assert assistant_message(_result()).native is None


def test_joins_the_text_parts_of_a_tool_result_with_a_blank_line() -> None:
    result = [TextPart("a"), ImagePart("image/png", "x"), TextPart("b")]
    assert tool_text(result) == "a\n\nb"
    assert tool_text("plain") == "plain"
    assert tool_images(result) == [ImagePart("image/png", "x")]
    assert tool_images("plain") == []


def test_refuses_a_tool_image_for_a_driver_without_vision() -> None:
    call = ChatCall(
        model="m",
        messages=[UserMessage("Go."), ToolMessage("t1", "f", [ImagePart("image/png", "x")])],
    )
    with pytest.raises(LlmError) as err:
        refuse_tool_images(call, frozenset(), "llama-cpp", "local")
    assert err.value.kind == "unsupported"
    assert (err.value.context["driver"], err.value.context["profile"]) == ("llama-cpp", "local")
    refuse_tool_images(call, frozenset({VISION}), "openai", "p")


def test_keeps_a_text_tool_result_for_a_driver_without_vision() -> None:
    call = ChatCall(model="m", messages=[ToolMessage("t1", "f", [TextPart("ok")])])
    refuse_tool_images(call, frozenset(), "llama-cpp", "local")


def test_gives_the_thinking_and_tool_result_names_from_the_package_root() -> None:
    import launchwright.llm as root
    from launchwright.llm.drivers.chat import contract

    names = [
        "NativeContent",
        "ThinkingBlock",
        "assistant_message",
        "tool_text",
        "tool_images",
        "refuse_tool_images",
        "split_tool_images",
    ]
    assert [getattr(root, n, None) for n in names] == [getattr(contract, n) for n in names]
    assert set(names) <= set(root.__all__)

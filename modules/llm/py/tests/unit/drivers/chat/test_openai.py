"""The openai and openai-compatible drivers: tool results with parts, thinking blocks and the
options per profile."""

from typing import Any

from launchwright.llm import DriverProfile, OpenAiChatDriver, OpenAiCompatibleChatDriver
from launchwright.llm.drivers.chat.contract import (
    AssistantMessage,
    ChatCall,
    ImagePart,
    NativeContent,
    TextPart,
    ThinkingBlock,
    ToolCall,
    ToolMessage,
    UserMessage,
)
from launchwright.llm.services.types import OMIT

PNG = "iVBORw0KGgo="
URL = f"data:image/png;base64,{PNG}"
SHOT = [TextPart("Page."), TextPart("Footer."), ImagePart("image/png", PNG)]


def _call(*messages: Any, **extra: Any) -> ChatCall:
    return ChatCall(model="m", messages=list(messages), **extra)


def _loop() -> ChatCall:
    return _call(
        UserMessage("Look."),
        AssistantMessage(
            "",
            [ToolCall("t1", "shot", {}), ToolCall("t2", "ping", {})],
            [ThinkingBlock("anthropic", "x", "s")],
        ),
        ToolMessage("t1", "shot", SHOT, is_error=True),
        ToolMessage("t2", "ping", [ImagePart("image/jpeg", "AAA=")]),
        UserMessage("Next."),
    )


def test_sends_tool_text_in_the_tool_message_and_images_in_one_user_message_after_the_run() -> None:
    body = OpenAiChatDriver(DriverProfile("p")).build_body(_loop())
    assert body["messages"][2:] == [
        {"role": "tool", "tool_call_id": "t1", "content": "Page.\n\nFooter."},
        {"role": "tool", "tool_call_id": "t2", "content": ""},
        {
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": URL}},
                {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,AAA="}},
            ],
        },
        {"role": "user", "content": "Next."},
    ]


def test_drops_thinking_blocks_from_the_assistant_message() -> None:
    body = OpenAiChatDriver(DriverProfile("p")).build_body(_loop())
    assert body["messages"][1] == {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            {"id": "t1", "type": "function", "function": {"name": "shot", "arguments": "{}"}},
            {"id": "t2", "type": "function", "function": {"name": "ping", "arguments": "{}"}},
        ],
    }


def test_rebuilds_an_assistant_message_that_carries_anthropic_native_content() -> None:
    native = NativeContent(
        "anthropic",
        [
            {"type": "thinking", "thinking": "x", "signature": "s"},
            {"type": "text", "text": " Raw text. "},
        ],
    )
    body = OpenAiChatDriver(DriverProfile("p")).build_body(
        _call(UserMessage("Hi."), AssistantMessage("Hello.", native=native))
    )
    assert body["messages"][1] == {"role": "assistant", "content": "Hello."}


def test_sends_tool_images_in_a_user_message_on_the_responses_api() -> None:
    body = OpenAiChatDriver(DriverProfile("p")).build_responses_body(
        _call(UserMessage("Look."), ToolMessage("t1", "shot", SHOT))
    )
    assert body["input"][1:] == [
        {"type": "function_call_output", "call_id": "t1", "output": "Page.\n\nFooter."},
        {"role": "user", "content": [{"type": "input_image", "image_url": URL}]},
    ]


def test_gives_two_profiles_on_one_driver_their_own_options() -> None:
    def body(name: str) -> dict[str, Any]:
        driver = OpenAiCompatibleChatDriver(DriverProfile(name, base_url="http://127.0.0.1:1/v1"))
        return driver.build_body(
            _call(
                UserMessage("Hi."),
                temperature=0.5,
                provider_options={"openai-compatible": {"top_p": 0.9}},
                profile_options={
                    "gateway": {"temperature": OMIT, "top_k": 3},
                    "local": {"seed": 1},
                },
            )
        )

    gateway, local = body("gateway"), body("local")
    assert "temperature" not in gateway
    assert (gateway["top_k"], gateway["top_p"]) == (3, 0.9)
    assert (local["temperature"], local["seed"], local["top_p"]) == (0.5, 1, 0.9)
    assert "top_k" not in local


def test_removes_an_omit_value_at_any_depth() -> None:
    body = OpenAiChatDriver(DriverProfile("p")).build_body(
        _call(
            UserMessage("Hi."),
            provider_options={
                "openai": {"metadata": {"keep": "1", "drop": OMIT}, "list": [1, OMIT]}
            },
        )
    )
    assert body["metadata"] == {"keep": "1"}
    assert body["list"] == [1]

"""The gemini driver: tool results with parts and an error flag, and the options per profile."""

from launchwright.llm import DriverProfile
from launchwright.llm.drivers.chat.contract import (
    AssistantMessage,
    ChatCall,
    ImagePart,
    TextPart,
    ThinkingBlock,
    ToolCall,
    ToolMessage,
    UserMessage,
)
from launchwright.llm.drivers.chat.gemini import build_gemini_body
from launchwright.llm.services.types import OMIT

PNG = "iVBORw0KGgo="


def test_sends_an_error_result_and_the_images_after_the_run_of_tool_results() -> None:
    body = build_gemini_body(
        ChatCall(
            model="m",
            messages=[
                UserMessage("Look."),
                AssistantMessage(
                    "",
                    [ToolCall("t1", "shot", {}), ToolCall("t2", "ping", {})],
                    [ThinkingBlock("anthropic", "x", "s")],
                ),
                ToolMessage("t1", "shot", [TextPart("Page."), ImagePart("image/png", PNG)]),
                ToolMessage("t2", "ping", "no route", is_error=True),
            ],
        ),
        DriverProfile("p"),
    )
    assert body["contents"][1:] == [
        {
            "role": "model",
            "parts": [
                {"functionCall": {"id": "t1", "name": "shot", "args": {}}},
                {"functionCall": {"id": "t2", "name": "ping", "args": {}}},
            ],
        },
        {
            "role": "user",
            "parts": [
                {"functionResponse": {"id": "t1", "name": "shot", "response": {"result": "Page."}}},
                {
                    "functionResponse": {
                        "id": "t2",
                        "name": "ping",
                        "response": {"error": "no route"},
                    }
                },
            ],
        },
        {"role": "user", "parts": [{"inlineData": {"mimeType": "image/png", "data": PNG}}]},
    ]


def test_merges_the_options_of_its_profile_and_removes_omit() -> None:
    body = build_gemini_body(
        ChatCall(
            model="m",
            messages=[UserMessage("Hi.")],
            provider_options={"gemini": {"safetySettings": []}},
            profile_options={"p": {"generationConfig": OMIT, "cachedContent": "c1"}},
        ),
        DriverProfile("p"),
    )
    assert "generationConfig" not in body
    assert (body["safetySettings"], body["cachedContent"]) == ([], "c1")

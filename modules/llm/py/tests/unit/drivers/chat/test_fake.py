"""The fake chat driver: tool results with parts reach it as given."""

import pytest
from launchwright.llm import FakeChatDriver, LlmError
from launchwright.llm.drivers.chat.contract import (
    TOOLS,
    ChatCall,
    ImagePart,
    TextPart,
    ToolMessage,
    UserMessage,
)


def _call() -> ChatCall:
    return ChatCall(
        model="m",
        messages=[
            UserMessage("Look."),
            ToolMessage(
                "t1", "shot", [TextPart("Page."), ImagePart("image/png", "x")], is_error=True
            ),
        ],
    )


async def test_keeps_a_tool_result_with_parts_as_given() -> None:
    fake = FakeChatDriver()
    await fake.chat(_call())
    assert fake.calls[0].messages[1] == _call().messages[1]


async def test_refuses_a_tool_image_without_the_vision_capability() -> None:
    with pytest.raises(LlmError) as err:
        await FakeChatDriver(capabilities=[TOOLS]).chat(_call())
    assert err.value.kind == "unsupported"

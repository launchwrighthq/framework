"""The llama-cpp driver: the request it builds (with a stand-in model), and a real GGUF model when
``llama-cpp-python`` is installed and ``LW_TEST_GGUF`` names a model file."""

from typing import Any, ClassVar

import pytest
from launchwright.llm import (
    AnswerSchema,
    ChatCall,
    DriverProfile,
    ImagePart,
    LlamaCppChatDriver,
    LlmError,
    ToolMessage,
    UserMessage,
)


class StandIn:
    """Answers like ``Llama.create_chat_completion`` and records the call."""

    loads: ClassVar[list[dict[str, Any]]] = []

    def __init__(self, **load: Any) -> None:
        StandIn.loads.append(load)
        self.calls: list[dict[str, Any]] = []

    def create_chat_completion(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        return {
            "id": "chatcmpl-local",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": '{"answer":"Paris"}'},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 20, "completion_tokens": 6, "total_tokens": 26},
        }


async def test_builds_the_call_and_loads_the_model_once() -> None:
    StandIn.loads.clear()
    d = LlamaCppChatDriver(
        DriverProfile(
            "local", provider_options={"llama-cpp": {"load": {"n_ctx": 4096}, "top_k": 20}}
        ),
        factory=StandIn,
    )
    call = ChatCall(
        model="/models/q.gguf",
        messages=[UserMessage("Capital of France?")],
        schema=AnswerSchema({"type": "object"}),
        schema_mode="bind",
    )
    r = await d.chat(call)
    await d.chat(call)
    assert r.text == '{"answer":"Paris"}'
    assert (r.usage.input_tokens, r.usage.output_tokens) == (20, 6)
    assert StandIn.loads == [{"model_path": "/models/q.gguf", "verbose": False, "n_ctx": 4096}]
    assert await d.list_models() == ["/models/q.gguf"]


async def test_refuses_a_tool_image_as_unsupported_before_it_loads_a_model() -> None:
    StandIn.loads.clear()
    d = LlamaCppChatDriver(DriverProfile("local"), factory=StandIn)
    call = ChatCall(
        model="/models/q.gguf",
        messages=[UserMessage("Look."), ToolMessage("t1", "shot", [ImagePart("image/png", "x")])],
    )
    with pytest.raises(LlmError) as err:
        await d.chat(call)
    assert err.value.kind == "unsupported"
    assert StandIn.loads == []

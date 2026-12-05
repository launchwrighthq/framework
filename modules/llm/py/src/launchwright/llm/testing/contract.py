"""The contract suite of the chat driver kind, the same cases as ``ts/src/testing/contract.mts``.

Each case puts a marker ``[case:<name>]`` in the request; real drivers run against the recorded
HTTP fixtures in ``modules/llm/fixtures/http``, which match on the marker. The case names are in
``modules/llm/fixtures/contract/chat.cases.json``, which both suites read.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Awaitable
from typing import Any

from launchwright.kernel import module_fixture
from launchwright.kernel.testing import ContractCase, define_contract

from ..drivers.chat.contract import (
    CHAT_SPEC_VERSION,
    MODELS,
    SCHEMA,
    STREAM,
    TOOLS,
    VISION,
    AnswerSchema,
    AssistantMessage,
    ChatCall,
    ChatDriver,
    ChatEvent,
    ContentPart,
    Finish,
    ImagePart,
    TextDelta,
    TextPart,
    ToolCall,
    ToolDef,
    ToolMessage,
    UserMessage,
)
from ..services.errors import LlmError, LlmErrorKind

CONTRACT_MODEL = "contract-model"
CONTRACT_KEY = "contract-key"
TINY_PNG = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAE"
    "hQGAhKmMIQAAAABJRU5ErkJggg=="
)
STATUS_CASES: list[tuple[int, LlmErrorKind]] = [
    (429, "rate_limit"),
    (400, "invalid_request"),
    (401, "auth"),
    (500, "server"),
]

WEATHER = ToolDef(
    "get_weather",
    "The current weather of a city.",
    {
        "type": "object",
        "properties": {"city": {"type": "string"}},
        "required": ["city"],
        "additionalProperties": False,
    },
)
ANSWER = AnswerSchema(
    {
        "type": "object",
        "properties": {"answer": {"type": "string"}},
        "required": ["answer"],
        "additionalProperties": False,
    },
    "answer",
)


def _call(text: str, **extra: Any) -> ChatCall:
    return ChatCall(
        model=CONTRACT_MODEL,
        api_key=CONTRACT_KEY,
        messages=[UserMessage(text)],
        max_tokens=256,
        **extra,
    )


async def _failure(awaitable: Awaitable[Any]) -> LlmError:
    try:
        await awaitable
    except LlmError as exc:
        return exc
    raise AssertionError("expected an LlmError")


async def _collect(events: AsyncIterator[ChatEvent]) -> list[ChatEvent]:
    return [e async for e in events]


async def _text(d: ChatDriver) -> None:
    r = await d.chat(_call("[case:text] Say hello."))
    assert r.text and r.text == r.text.strip()
    assert r.stop_reason == "end"
    assert r.tool_calls == []
    assert (r.usage.input_tokens or 0) > 0 and (r.usage.output_tokens or 0) > 0
    assert r.model


async def _tools(d: ChatDriver) -> None:
    if not d.supports(TOOLS):
        return
    r = await d.chat(
        _call("[case:tools] What is the weather in Paris?", tools=[WEATHER], tool_choice="required")
    )
    assert r.stop_reason == "tool_use"
    assert len(r.tool_calls) == 1
    assert r.tool_calls[0].name == "get_weather"
    assert isinstance(r.tool_calls[0].id, str)
    assert isinstance(r.tool_calls[0].arguments.get("city"), str)


async def _tool_result(d: ChatDriver) -> None:
    if not d.supports(TOOLS):
        return
    r = await d.chat(
        ChatCall(
            model=CONTRACT_MODEL,
            api_key=CONTRACT_KEY,
            tools=[WEATHER],
            messages=[
                UserMessage("[case:tool-result] What is the weather in Paris?"),
                AssistantMessage("", [ToolCall("call_1", "get_weather", {"city": "Paris"})]),
                ToolMessage("call_1", "get_weather", '{"temp_c":18,"sky":"clear"}'),
            ],
        )
    )
    assert r.text and r.stop_reason == "end"


async def _tool_parts(d: ChatDriver) -> None:
    if not d.supports(TOOLS):
        return
    shot: list[ContentPart] = [
        TextPart("The page shows a weather map."),
        ImagePart("image/png", TINY_PNG),
    ]
    run = d.chat(
        ChatCall(
            model=CONTRACT_MODEL,
            api_key=CONTRACT_KEY,
            tools=[WEATHER],
            messages=[
                UserMessage("[case:tool-parts] What is the weather in Paris?"),
                AssistantMessage("", [ToolCall("call_1", "get_weather", {"city": "Paris"})]),
                ToolMessage("call_1", "get_weather", shot, is_error=True),
            ],
        )
    )
    if not d.supports(VISION):
        assert (await _failure(run)).kind == "unsupported"
        return
    r = await run
    assert r.text and r.stop_reason == "end"


async def _schema(d: ChatDriver) -> None:
    if not d.supports(SCHEMA):
        return
    r = await d.chat(
        _call("[case:schema] Name the capital of France.", schema=ANSWER, schema_mode="bind")
    )
    assert isinstance(json.loads(r.text).get("answer"), str)


async def _vision(d: ChatDriver) -> None:
    if not d.supports(VISION):
        return
    content: list[ImagePart | TextPart] = [
        ImagePart("image/png", TINY_PNG),
        TextPart("[case:vision] What colour is this image?"),
    ]
    r = await d.chat(
        ChatCall(model=CONTRACT_MODEL, api_key=CONTRACT_KEY, messages=[UserMessage(content)])
    )
    assert r.text


async def _stream(d: ChatDriver) -> None:
    if not d.supports(STREAM):
        return
    events = await _collect(d.stream(_call("[case:stream] Count to three.")))
    deltas = [e.delta for e in events if isinstance(e, TextDelta)]
    assert len(deltas) > 1
    last = events[-1]
    assert isinstance(last, Finish)
    assert "".join(deltas).strip() == last.result.text
    assert (last.result.usage.output_tokens or 0) > 0
    assert sum(isinstance(e, Finish) for e in events) == 1


async def _blank(d: ChatDriver) -> None:
    r = await d.chat(_call("[case:blank] Say nothing."))
    assert r.text == ""
    assert r.tool_calls == []


async def _status(d: ChatDriver, data: Any) -> dict[str, Any]:
    """The data case of one HTTP status in the cases file: the facts of the LlmError."""
    err = await _failure(d.chat(_call(f"[case:status-{data['status']}] Hello.")))
    return {
        "kind": err.kind,
        "status": err.status,
        "retryAfterMs": err.retry_after_ms,
        "keyInMessage": CONTRACT_KEY in err.message,
    }


async def _stream_error(d: ChatDriver) -> None:
    if not d.supports(STREAM):
        return
    err = await _failure(_collect(d.stream(_call("[case:status-500] Hello."))))
    assert err.kind == "server"


async def _models(d: ChatDriver) -> None:
    if not d.supports(MODELS):
        return
    models = await d.list_models(api_key=CONTRACT_KEY)
    assert models and all(isinstance(m, str) for m in models)


# The case names, shared with the TS suite: fixtures/contract/chat.cases.json.
CASES = module_fixture("launchwright.llm", "contract")


CHAT_CONTRACT = define_contract(
    "chat",
    CHAT_SPEC_VERSION,
    [
        ContractCase("a text answer has text, usage and the model", _text),
        ContractCase("a required tool gives a tool call with parsed arguments", _tools),
        ContractCase("a tool result goes back and the model answers", _tool_result),
        ContractCase(
            "a tool result with an image and an error flag goes back, or fails as unsupported",
            _tool_parts,
        ),
        ContractCase("a schema answer is JSON that matches the schema", _schema),
        ContractCase("an image part is accepted", _vision),
        ContractCase("a stream yields text deltas and ends with finish", _stream),
        ContractCase("a blank answer comes back as empty text, not an error", _blank),
        ContractCase("a stream error before the first delta fails with LlmError", _stream_error),
        ContractCase("the model list gives model ids", _models),
    ],
    cases_file=CASES / "chat.cases.json",
    data=_status,
)

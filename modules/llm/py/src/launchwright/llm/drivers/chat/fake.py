"""A chat driver for tests. It reads the same contract markers as the TS fake."""

from __future__ import annotations

import inspect
import json
import math
import re
from collections.abc import AsyncIterator, Awaitable, Callable, Iterable, Mapping
from dataclasses import replace
from typing import Any

from launchwright.kernel import BaseDriver

from ...services.errors import LlmError, kind_of_status
from ...services.types import Usage
from .contract import (
    CACHE,
    CHAT_SPEC_VERSION,
    MODELS,
    SCHEMA,
    STREAM,
    THINKING,
    TOOLS,
    VISION,
    ChatCall,
    ChatEvent,
    ChatResult,
    Finish,
    TextDelta,
    ToolCall,
    ToolCallEvent,
    UserMessage,
    refuse_tool_images,
    user_text,
)

type FakeReply = (
    ChatResult
    | BaseException
    | Mapping[str, Any]
    | Callable[[ChatCall], Mapping[str, Any] | Awaitable[Mapping[str, Any]]]
)


def marker_failure(text: str, driver: str = "fake") -> LlmError | None:
    """``[case:status-NNN]`` gives the LlmError of HTTP status NNN (a 429 asks for a 2 s wait)."""
    m = re.search(r"\[case:status-(\d{3})\]", text)
    if not m:
        return None
    status = int(m[1])
    return LlmError(
        kind_of_status(status),
        f"{driver} answered HTTP {status} (fake)",
        status=status,
        driver=driver,
        retry_after_ms=2000 if status == 429 else None,
    )


def sample_of(schema: Any) -> Any:
    """A sample of a JSON schema: the first enum value, ``sample``, 0, False, [] or an object."""
    s = schema if isinstance(schema, Mapping) else {}
    if isinstance(s.get("enum"), list) and s["enum"]:
        return s["enum"][0]
    kind = s.get("type")
    kind = kind[0] if isinstance(kind, list) else kind
    if kind == "object" or "properties" in s:
        return {k: sample_of(v) for k, v in (s.get("properties") or {}).items()}
    return {"string": "sample", "number": 0, "integer": 0, "boolean": False, "array": []}.get(
        str(kind)
    )


def _tokens(text: str) -> int:
    return max(1, math.ceil(len(text) / 4))


class FakeChatDriver(BaseDriver):
    """A chat driver for tests. Without scripted replies it answers in a fixed way: a tool call to
    the first tool when the last message is from the user, a sample JSON value for a schema, and
    ``Fake answer to: <text>`` otherwise. ``push`` queues replies; ``calls`` records each call.
    Without ``vision`` in ``capabilities``, a tool result with an image fails as ``unsupported``."""

    def __init__(
        self,
        name: str = "fake",
        replies: list[FakeReply] | None = None,
        capabilities: Iterable[str] = (TOOLS, VISION, SCHEMA, STREAM, THINKING, CACHE, MODELS),
    ) -> None:
        super().__init__(name, CHAT_SPEC_VERSION, capabilities)
        self.calls: list[ChatCall] = []
        self.replies: list[FakeReply] = list(replies or [])

    def push(self, *replies: FakeReply) -> FakeChatDriver:
        self.replies.extend(replies)
        return self

    async def chat(self, call: ChatCall) -> ChatResult:
        refuse_tool_images(call, self.capabilities, self.name)
        self.calls.append(call)
        if self.replies:
            reply = self.replies.pop(0)
            if isinstance(reply, BaseException):
                raise reply
            if isinstance(reply, ChatResult):
                return reply
            if callable(reply):
                got = reply(call)
                reply = await got if inspect.isawaitable(got) else got
            base = ChatResult("", [], "end", Usage(1, 1), call.model)
            return replace(base, **dict(reply))
        return self._answer(call)

    async def stream(self, call: ChatCall) -> AsyncIterator[ChatEvent]:
        result = await self.chat(call)
        for word in re.findall(r"\S+\s*", result.text):
            yield TextDelta(word)
        for tc in result.tool_calls:
            yield ToolCallEvent(tc)
        yield Finish(result)

    async def list_models(self, *, api_key: str | None = None) -> list[str]:
        return ["fake-small", "fake-large"]

    def _answer(self, call: ChatCall) -> ChatResult:
        text = user_text(call)
        failure = marker_failure(text, self.name)
        if failure is not None:
            raise failure
        inp = _tokens((call.system or "") + text)
        meta = {"fake": {"calls": len(self.calls)}}
        if "[case:blank]" in text:
            return ChatResult("", [], "end", Usage(inp, 1), call.model, meta)
        last = call.messages[-1] if call.messages else None
        if call.tools and call.tool_choice != "none" and isinstance(last, UserMessage):
            tool = call.tools[0]
            args = sample_of(tool.parameters) or {}
            tc = ToolCall(f"fake_call_{len(self.calls)}", tool.name, args)
            return ChatResult("", [tc], "tool_use", Usage(inp, 8), call.model, meta)
        if call.schema is not None:
            answer = json.dumps(sample_of(call.schema.schema), separators=(",", ":"))
        else:
            answer = "Fake answer to: " + " ".join(text.split())[:80]
        return ChatResult(answer, [], "end", Usage(inp, _tokens(answer)), call.model, meta)

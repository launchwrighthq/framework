"""The openai chat driver: Chat Completions, and the Responses API when
``provider_options['openai']['api']`` is ``responses``. The same rules as the TS driver."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Iterator, Mapping, Sequence
from typing import Any

from launchwright.kernel import BaseDriver

from ...services.errors import LlmError
from ...services.http import HttpCall, event_json, join_url, send_json, stream
from ...services.types import DriverProfile, Usage, merged_options, without_omit
from .contract import (
    CHAT_SPEC_VERSION,
    MODELS,
    SCHEMA,
    STREAM,
    THINKING,
    TOOLS,
    VISION,
    AssistantMessage,
    ChatCall,
    ChatEvent,
    ChatMessage,
    ChatResult,
    ContentPart,
    Finish,
    ImagePart,
    StopReason,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    ToolCallEvent,
    ToolDef,
    UserMessage,
    clamp_max_tokens,
    split_tool_images,
    system_with_schema,
    tool_text,
)

OPENAI_BASE_URL = "https://api.openai.com/v1"
_STEERING = {"api"}


def _content(content: str | Sequence[ContentPart]) -> Any:
    if isinstance(content, str):
        return content
    return [
        {"type": "image_url", "image_url": {"url": f"data:{p.media_type};base64,{p.data}"}}
        if isinstance(p, ImagePart)
        else {"type": "text", "text": p.text}
        for p in content
    ]


def to_completions_messages(
    system: str | None, messages: Sequence[ChatMessage]
) -> list[dict[str, Any]]:
    """Neutral messages to Chat Completions messages. A tool message holds the text of a tool
    result; the images of a run of tool results go into one user message after the run."""
    out: list[dict[str, Any]] = [{"role": "system", "content": system}] if system else []
    for m in split_tool_images(messages):
        if isinstance(m, UserMessage):
            out.append({"role": "user", "content": _content(m.content)})
        elif isinstance(m, AssistantMessage):
            msg: dict[str, Any] = {"role": "assistant", "content": m.content or None}
            if m.tool_calls:
                msg["tool_calls"] = [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {
                            "name": tc.name,
                            "arguments": json.dumps(dict(tc.arguments), separators=(",", ":")),
                        },
                    }
                    for tc in m.tool_calls
                ]
            out.append(msg)
        else:
            out.append(
                {"role": "tool", "tool_call_id": m.tool_call_id, "content": tool_text(m.result)}
            )
    return out


def to_responses_input(messages: Sequence[ChatMessage]) -> list[dict[str, Any]]:
    """Neutral messages to Responses API input items, with the tool images as in completions."""
    out: list[dict[str, Any]] = []
    for m in split_tool_images(messages):
        if isinstance(m, UserMessage):
            parts = (
                [{"type": "input_text", "text": m.content}]
                if isinstance(m.content, str)
                else [
                    {"type": "input_image", "image_url": f"data:{p.media_type};base64,{p.data}"}
                    if isinstance(p, ImagePart)
                    else {"type": "input_text", "text": p.text}
                    for p in m.content
                ]
            )
            out.append({"role": "user", "content": parts})
        elif isinstance(m, AssistantMessage):
            if m.content:
                out.append({"role": "assistant", "content": m.content})
            for tc in m.tool_calls:
                out.append(
                    {
                        "type": "function_call",
                        "call_id": tc.id,
                        "name": tc.name,
                        "arguments": json.dumps(dict(tc.arguments), separators=(",", ":")),
                    }
                )
        else:
            out.append(
                {
                    "type": "function_call_output",
                    "call_id": m.tool_call_id,
                    "output": tool_text(m.result),
                }
            )
    return out


def _args(raw: str | None, driver: str) -> dict[str, Any]:
    if not raw or not raw.strip():
        return {}
    try:
        return dict(json.loads(raw))
    except ValueError as exc:
        raise LlmError(
            "malformed",
            f"{driver} gave tool arguments that are not JSON: {raw[:200]}",
            driver=driver,
        ) from exc


def add_tool_deltas(acc: dict[int, dict[str, str]], delta: Mapping[str, Any]) -> None:
    """Add the tool call parts of one stream delta to ``acc``, by the index of each call."""
    for tc in delta.get("tool_calls") or []:
        cur = acc.setdefault(tc.get("index", 0), {"id": "", "name": "", "args": ""})
        cur["id"] = tc.get("id") or cur["id"]
        fn = tc.get("function") or {}
        cur["name"] = fn.get("name") or cur["name"]
        cur["args"] += fn.get("arguments") or ""


def stream_end(
    acc: dict[int, dict[str, str]],
    driver: str,
    text: str,
    finish: Any,
    usage: Any,
    model: str,
    rid: Any,
) -> Iterator[ChatEvent]:
    """The last events of a Chat Completions stream: one ``ToolCallEvent`` per tool call that
    ``add_tool_deltas`` collected (in index order, without a nameless one), then ``Finish``."""
    calls = [
        ToolCall(t["id"], t["name"], _args(t["args"], driver))
        for _, t in sorted(acc.items())
        if t["name"]
    ]
    for tc in calls:
        yield ToolCallEvent(tc)
    yield Finish(
        ChatResult(
            text.strip(),
            calls,
            stop_of_finish(finish),
            completions_usage(usage),
            model,
            {driver: {"id": rid}},
        )
    )


def completions_tools(tools: Sequence[ToolDef]) -> list[dict[str, Any]]:
    """The ``tools`` of a Chat Completions body: one function entry per tool."""
    return [
        {
            "type": "function",
            "function": {
                "name": t.name,
                "description": t.description,
                "parameters": dict(t.parameters),
            },
        }
        for t in tools
    ]


def stop_of_finish(finish: str | None) -> StopReason:
    if finish in ("tool_calls", "function_call"):
        return "tool_use"
    if finish == "length":
        return "max_tokens"
    if finish == "stop":
        return "end"
    if finish == "content_filter":
        return "refusal"
    return "other"


def completions_usage(u: Mapping[str, Any] | None) -> Usage:
    """``prompt_tokens`` includes the cached tokens; ``input_tokens`` does not."""
    if not u:
        return Usage()
    cached = (u.get("prompt_tokens_details") or {}).get(
        "cached_tokens", u.get("prompt_cache_hit_tokens")
    )
    prompt = u.get("prompt_tokens")
    return Usage(
        input_tokens=None if prompt is None else prompt - (cached or 0),
        output_tokens=u.get("completion_tokens"),
        cache_read_tokens=cached,
        thinking_tokens=(u.get("completion_tokens_details") or {}).get("reasoning_tokens"),
    )


def _responses_usage(u: Mapping[str, Any] | None) -> Usage:
    if not u:
        return Usage()
    cached = (u.get("input_tokens_details") or {}).get("cached_tokens")
    inp = u.get("input_tokens")
    return Usage(
        input_tokens=None if inp is None else inp - (cached or 0),
        output_tokens=u.get("output_tokens"),
        cache_read_tokens=cached,
        thinking_tokens=(u.get("output_tokens_details") or {}).get("reasoning_tokens"),
    )


class OpenAiChatDriver(BaseDriver):
    """The openai chat driver. ``provider_options[<driver name>]`` is merged into the body last."""

    def __init__(self, profile: DriverProfile, name: str = "openai") -> None:
        super().__init__(name, CHAT_SPEC_VERSION, [TOOLS, VISION, SCHEMA, STREAM, THINKING, MODELS])
        self.profile = profile

    def base_url(self) -> str:
        return self.profile.base_url or OPENAI_BASE_URL

    def headers(self, api_key: str | None) -> dict[str, str]:
        return {"authorization": f"Bearer {api_key}"} if api_key else {}

    def options(self, call: ChatCall) -> dict[str, Any]:
        return merged_options(self.profile, call.provider_options, self.name, call.profile_options)

    def passthrough(self, call: ChatCall) -> dict[str, Any]:
        return {k: v for k, v in self.options(call).items() if k not in _STEERING}

    def thinking_fields(self, call: ChatCall) -> dict[str, Any]:
        if call.effort:
            return {"reasoning_effort": call.effort}
        if call.thinking == "off":
            return {"reasoning_effort": "none"}
        return {}

    def max_tokens_field(self) -> str:
        return "max_completion_tokens"

    def _responses(self, call: ChatCall) -> bool:
        return self.options(call).get("api") == "responses"

    def build_body(self, call: ChatCall) -> dict[str, Any]:
        """The Chat Completions body of a call."""
        body: dict[str, Any] = {
            "model": call.model,
            "messages": to_completions_messages(system_with_schema(call), call.messages),
            self.max_tokens_field(): clamp_max_tokens(call.max_tokens, self.profile.max_tokens),
        }
        if call.temperature is not None and not self.profile.no_temperature:
            body["temperature"] = call.temperature
        if call.tools:
            body["tools"] = completions_tools(call.tools)
            if call.tool_choice:
                body["tool_choice"] = call.tool_choice
        if call.schema is not None:
            body["response_format"] = (
                {
                    "type": "json_schema",
                    "json_schema": {
                        "name": call.schema.name or "answer",
                        "schema": dict(call.schema.schema),
                        "strict": True,
                    },
                }
                if call.schema_mode == "bind"
                else {"type": "json_object"}
            )
        return dict(without_omit({**body, **self.thinking_fields(call), **self.passthrough(call)}))

    def build_responses_body(self, call: ChatCall) -> dict[str, Any]:
        """The Responses API body of a call."""
        body: dict[str, Any] = {
            "model": call.model,
            "input": to_responses_input(call.messages),
            "max_output_tokens": clamp_max_tokens(call.max_tokens, self.profile.max_tokens),
        }
        system = system_with_schema(call)
        if system:
            body["instructions"] = system
        if call.temperature is not None and not self.profile.no_temperature:
            body["temperature"] = call.temperature
        if call.tools:
            body["tools"] = [
                {
                    "type": "function",
                    "name": t.name,
                    "description": t.description,
                    "parameters": dict(t.parameters),
                }
                for t in call.tools
            ]
            if call.tool_choice:
                body["tool_choice"] = call.tool_choice
        if call.schema is not None:
            body["text"] = {
                "format": {
                    "type": "json_schema",
                    "name": call.schema.name or "answer",
                    "schema": dict(call.schema.schema),
                    "strict": True,
                }
                if call.schema_mode == "bind"
                else {"type": "json_object"}
            }
        if call.effort:
            body["reasoning"] = {"effort": call.effort}
        elif call.thinking == "off":
            body["reasoning"] = {"effort": "none"}
        return dict(without_omit({**body, **self.passthrough(call)}))

    def _http(self, call: ChatCall, path: str, body: Any) -> HttpCall:
        return HttpCall(
            self.name,
            self.profile,
            join_url(self.base_url(), path),
            model=call.model,
            headers=self.headers(call.api_key),
            json_body=body,
        )

    async def chat(self, call: ChatCall) -> ChatResult:
        if self._responses(call):
            return self._parse_responses(
                await send_json(self._http(call, "responses", self.build_responses_body(call))),
                call.model,
            )
        data = await send_json(self._http(call, "chat/completions", self.build_body(call)))
        choice = (data.get("choices") or [{}])[0]
        msg = choice.get("message") or {}
        calls = [
            ToolCall(
                str(tc.get("id", "")),
                tc["function"]["name"],
                _args(tc["function"].get("arguments"), self.name),
            )
            for tc in msg.get("tool_calls") or []
            if (tc.get("function") or {}).get("name")
        ]
        meta: dict[str, Any] = {"id": data.get("id")}
        reasoning = msg.get("reasoning_content") or msg.get("reasoning")
        if isinstance(reasoning, str) and reasoning:
            meta["reasoning"] = reasoning
        if msg.get("refusal"):
            meta["refusal"] = msg["refusal"]
        stop = "refusal" if msg.get("refusal") else stop_of_finish(choice.get("finish_reason"))
        return ChatResult(
            str(msg.get("content") or "").strip(),
            calls,
            stop,
            completions_usage(data.get("usage")),
            data.get("model") or call.model,
            {self.name: meta},
        )

    def _parse_responses(self, data: Mapping[str, Any], requested: str) -> ChatResult:
        text, calls, refusal = "", [], False
        for item in data.get("output") or []:
            if item.get("type") == "message":
                for c in item.get("content") or []:
                    if c.get("type") == "output_text":
                        text += c.get("text", "")
                    if c.get("type") == "refusal":
                        refusal = True
            elif item.get("type") == "function_call":
                calls.append(
                    ToolCall(
                        str(item.get("call_id") or item.get("id") or ""),
                        item["name"],
                        _args(item.get("arguments"), self.name),
                    )
                )
        incomplete = (
            data.get("status") == "incomplete"
            and (data.get("incomplete_details") or {}).get("reason") == "max_output_tokens"
        )
        stop: StopReason = (
            "refusal" if refusal else "tool_use" if calls else "max_tokens" if incomplete else "end"
        )
        return ChatResult(
            text.strip(),
            calls,
            stop,
            _responses_usage(data.get("usage")),
            data.get("model") or requested,
            {self.name: {"id": data.get("id"), "api": "responses"}},
        )

    async def stream(self, call: ChatCall) -> AsyncIterator[ChatEvent]:
        if self._responses(call):
            async for e in self._stream_responses(call):
                yield e
            return
        body = {**self.build_body(call), "stream": True, "stream_options": {"include_usage": True}}
        text, finish, usage, model, rid = "", None, None, call.model, ""
        acc: dict[int, dict[str, str]] = {}
        async with stream(self._http(call, "chat/completions", body)) as events:
            async for sse in events:
                if sse.data == "[DONE]":
                    break
                chunk = event_json(sse, self.name)
                if chunk.get("error"):
                    raise LlmError(
                        "server",
                        f"{self.name} stream error: {json.dumps(chunk['error'])[:300]}",
                        driver=self.name,
                        profile=self.profile.name,
                    )
                model = chunk.get("model") or model
                rid = chunk.get("id") or rid
                usage = chunk.get("usage") or usage
                choice = (chunk.get("choices") or [{}])[0]
                delta = choice.get("delta") or {}
                if isinstance(delta.get("content"), str) and delta["content"]:
                    text += delta["content"]
                    yield TextDelta(delta["content"])
                thought = delta.get("reasoning_content") or delta.get("reasoning")
                if isinstance(thought, str) and thought:
                    yield ThinkingDelta(thought)
                add_tool_deltas(acc, delta)
                finish = choice.get("finish_reason") or finish
        for event in stream_end(acc, self.name, text, finish, usage, model, rid):
            yield event

    async def _stream_responses(self, call: ChatCall) -> AsyncIterator[ChatEvent]:
        body = {**self.build_responses_body(call), "stream": True}
        async with stream(self._http(call, "responses", body)) as events:
            async for e in events:
                if e.data == "[DONE]":
                    break
                ev = event_json(e, self.name)
                kind = ev.get("type")
                if kind == "response.output_text.delta" and isinstance(ev.get("delta"), str):
                    yield TextDelta(ev["delta"])
                elif kind == "response.reasoning_summary_text.delta" and isinstance(
                    ev.get("delta"), str
                ):
                    yield ThinkingDelta(ev["delta"])
                elif kind in ("error", "response.failed"):
                    raise LlmError(
                        "server",
                        f"{self.name} stream error: {json.dumps(ev)[:300]}",
                        driver=self.name,
                        profile=self.profile.name,
                    )
                elif kind == "response.completed":
                    result = self._parse_responses(ev.get("response") or {}, call.model)
                    for tc in result.tool_calls:
                        yield ToolCallEvent(tc)
                    yield Finish(result)
                    return
        raise LlmError(
            "malformed",
            f"{self.name} ended the stream without response.completed.",
            driver=self.name,
            profile=self.profile.name,
        )

    async def list_models(self, *, api_key: str | None = None) -> list[str]:
        data = await send_json(
            HttpCall(
                self.name,
                self.profile,
                join_url(self.base_url(), "models"),
                method="GET",
                headers=self.headers(api_key),
            )
        )
        return [str(m["id"]) for m in data.get("data") or [] if m.get("id")]

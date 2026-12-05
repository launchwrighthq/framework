"""The gemini chat driver: generateContent and streamGenerateContent. The rules of the TS driver."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Mapping, Sequence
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
    Finish,
    ImagePart,
    StopReason,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    ToolCallEvent,
    ToolMessage,
    UserMessage,
    clamp_max_tokens,
    split_tool_images,
    system_with_schema,
    tool_text,
)

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
_LEVELS = {"low": "low", "medium": "medium", "high": "high", "xhigh": "high", "max": "high"}


def gemini_headers(api_key: str | None) -> dict[str, str]:
    """The key goes in a header, never in the URL."""
    return {"x-goog-api-key": api_key} if api_key else {}


def _tool_response(m: ToolMessage) -> dict[str, Any]:
    result = tool_text(m.result)
    if m.is_error:
        return {"error": result}
    trimmed = result.strip()
    if trimmed.startswith("{"):
        try:
            parsed = json.loads(trimmed)
        except ValueError:
            return {"result": result}
        if isinstance(parsed, dict):
            return parsed
    return {"result": result}


def to_gemini_contents(messages: Sequence[ChatMessage]) -> list[dict[str, Any]]:
    """Neutral messages to Gemini contents. Consecutive tool results share one user turn, and the
    images of the run go into one user turn after it."""
    out: list[dict[str, Any]] = []
    for m in split_tool_images(messages):
        if isinstance(m, UserMessage):
            parts = (
                [{"text": m.content}]
                if isinstance(m.content, str)
                else [
                    {"inlineData": {"mimeType": p.media_type, "data": p.data}}
                    if isinstance(p, ImagePart)
                    else {"text": p.text}
                    for p in m.content
                ]
            )
            out.append({"role": "user", "parts": parts})
        elif isinstance(m, AssistantMessage):
            model_parts: list[dict[str, Any]] = [{"text": m.content}] if m.content else []
            model_parts += [
                {"functionCall": {"id": tc.id, "name": tc.name, "args": dict(tc.arguments)}}
                for tc in m.tool_calls
            ]
            out.append({"role": "model", "parts": model_parts})
        else:
            part = {
                "functionResponse": {
                    "id": m.tool_call_id,
                    "name": m.name,
                    "response": _tool_response(m),
                }
            }
            last = out[-1] if out else None
            if (
                last is not None
                and last["role"] == "user"
                and all("functionResponse" in p for p in last["parts"])
            ):
                last["parts"].append(part)
            else:
                out.append({"role": "user", "parts": [part]})
    return out


def build_gemini_body(call: ChatCall, profile: DriverProfile) -> dict[str, Any]:
    """The generateContent body of a call."""
    body: dict[str, Any] = {"contents": to_gemini_contents(call.messages)}
    system = system_with_schema(call)
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    gen: dict[str, Any] = {"maxOutputTokens": clamp_max_tokens(call.max_tokens, profile.max_tokens)}
    if call.temperature is not None and not profile.no_temperature:
        gen["temperature"] = call.temperature
    if call.schema is not None:
        gen["responseMimeType"] = "application/json"
        if call.schema_mode == "bind":
            gen["responseJsonSchema"] = dict(call.schema.schema)
    if call.effort:
        gen["thinkingConfig"] = {"thinkingLevel": _LEVELS[call.effort]}
    elif call.thinking == "off" and not profile.always_thinks:
        gen["thinkingConfig"] = {"thinkingBudget": 0}
    elif call.thinking == "on":
        gen["thinkingConfig"] = {"thinkingBudget": -1}
    body["generationConfig"] = gen
    if call.tools:
        body["tools"] = [
            {
                "functionDeclarations": [
                    {
                        "name": t.name,
                        "description": t.description,
                        "parametersJsonSchema": dict(t.parameters),
                    }
                    for t in call.tools
                ]
            }
        ]
        mode = (
            "ANY"
            if call.tool_choice == "required"
            else "NONE"
            if call.tool_choice == "none"
            else "AUTO"
        )
        body["toolConfig"] = {"functionCallingConfig": {"mode": mode}}
    options = merged_options(profile, call.provider_options, "gemini", call.profile_options)
    return dict(without_omit({**body, **options}))


def gemini_usage(u: Mapping[str, Any] | None) -> Usage:
    """``promptTokenCount`` includes the cached tokens; ``output_tokens`` adds the thoughts."""
    if not u:
        return Usage()
    cached = u.get("cachedContentTokenCount")
    thoughts = u.get("thoughtsTokenCount")
    prompt = u.get("promptTokenCount")
    candidates = u.get("candidatesTokenCount")
    out = None if candidates is None and thoughts is None else (candidates or 0) + (thoughts or 0)
    return Usage(
        input_tokens=None if prompt is None else prompt - (cached or 0),
        output_tokens=out,
        cache_read_tokens=cached,
        thinking_tokens=thoughts,
    )


def _finish(reason: str | None, has_tools: bool) -> StopReason:
    if has_tools:
        return "tool_use"
    if reason == "STOP":
        return "end"
    if reason == "MAX_TOKENS":
        return "max_tokens"
    if reason in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "RECITATION"):
        return "refusal"
    return "other"


class GeminiChatDriver(BaseDriver):
    """The gemini chat driver. A function call without an id gets ``call_<n>``."""

    def __init__(self, profile: DriverProfile) -> None:
        super().__init__(
            "gemini", CHAT_SPEC_VERSION, [TOOLS, VISION, SCHEMA, STREAM, THINKING, MODELS]
        )
        self.profile = profile

    def _url(self, path: str) -> str:
        return join_url(self.profile.base_url or GEMINI_BASE_URL, path)

    def _http(self, call: ChatCall, path: str) -> HttpCall:
        return HttpCall(
            "gemini",
            self.profile,
            self._url(path),
            model=call.model,
            headers=gemini_headers(call.api_key),
            json_body=build_gemini_body(call, self.profile),
        )

    async def chat(self, call: ChatCall) -> ChatResult:
        return self._parse(
            [await send_json(self._http(call, f"models/{call.model}:generateContent"))], call.model
        )

    def _parse(self, chunks: Sequence[Mapping[str, Any]], requested: str) -> ChatResult:
        text, finish, usage, model, blocked = "", None, None, requested, None
        calls: list[ToolCall] = []
        for data in chunks:
            blocked = (data.get("promptFeedback") or {}).get("blockReason") or blocked
            usage = data.get("usageMetadata") or usage
            model = data.get("modelVersion") or model
            cand = (data.get("candidates") or [{}])[0]
            finish = cand.get("finishReason") or finish
            for part in (cand.get("content") or {}).get("parts") or []:
                if part.get("thought"):
                    continue
                if isinstance(part.get("text"), str):
                    text += part["text"]
                fc = part.get("functionCall")
                if fc:
                    calls.append(
                        ToolCall(
                            str(fc.get("id") or f"call_{len(calls) + 1}"),
                            fc["name"],
                            fc.get("args") or {},
                        )
                    )
        stop: StopReason = "refusal" if blocked else _finish(finish, bool(calls))
        meta: dict[str, Any] = {"finishReason": finish}
        if blocked:
            meta["blockReason"] = blocked
        return ChatResult(text.strip(), calls, stop, gemini_usage(usage), model, {"gemini": meta})

    async def stream(self, call: ChatCall) -> AsyncIterator[ChatEvent]:
        chunks: list[Mapping[str, Any]] = []
        async with stream(
            self._http(call, f"models/{call.model}:streamGenerateContent?alt=sse")
        ) as events:
            async for e in events:
                chunk = event_json(e, "gemini")
                if chunk.get("error"):
                    raise LlmError(
                        "server",
                        f"gemini stream error: {json.dumps(chunk['error'])[:300]}",
                        driver="gemini",
                        profile=self.profile.name,
                    )
                chunks.append(chunk)
                for part in ((chunk.get("candidates") or [{}])[0].get("content") or {}).get(
                    "parts"
                ) or []:
                    if isinstance(part.get("text"), str) and part["text"]:
                        yield (
                            ThinkingDelta(part["text"])
                            if part.get("thought")
                            else TextDelta(part["text"])
                        )
        result = self._parse(chunks, call.model)
        for tc in result.tool_calls:
            yield ToolCallEvent(tc)
        yield Finish(result)

    async def list_models(self, *, api_key: str | None = None) -> list[str]:
        data = await send_json(
            HttpCall(
                "gemini",
                self.profile,
                self._url("models?pageSize=1000"),
                method="GET",
                headers=gemini_headers(api_key),
            )
        )
        return [
            str(m.get("name", "")).removeprefix("models/")
            for m in data.get("models") or []
            if m.get("name")
        ]

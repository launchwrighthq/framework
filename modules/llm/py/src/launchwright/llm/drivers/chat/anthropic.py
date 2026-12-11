"""The anthropic chat driver: the Messages API through the official SDK (``anthropic``).

The same rules as the TS driver: no ``temperature`` (the SDK sends API version 2026-10-21, which
refuses sampling parameters), adaptive or disabled thinking, ``output_config`` for effort and a
bound schema, at most four cache breakpoints, and ``provider_options['anthropic']`` merged last.
A model on a refusal list of ``fixtures/models.json`` gets no disabled thinking and no forced tool
choice. An answer keeps its content blocks as native content, and the next turn sends them back
unchanged.
"""

from __future__ import annotations

import copy
import json
from collections.abc import AsyncIterator, Mapping, Sequence
from typing import Any, cast

import anthropic
from launchwright.kernel import BaseDriver

from ...services.errors import LlmError, as_llm_error, kind_of_status, retry_after_ms_of
from ...services.model_data import lists_model, model_data, refuses_disabled_thinking
from ...services.types import DriverProfile, Usage, merged_options, without_omit
from .contract import (
    CACHE,
    CHAT_SPEC_VERSION,
    MODELS,
    SCHEMA,
    STREAM,
    THINKING,
    TOOLS,
    VISION,
    AssistantMessage,
    CacheTtl,
    ChatCall,
    ChatEvent,
    ChatMessage,
    ChatResult,
    ContentPart,
    Finish,
    ImagePart,
    NativeContent,
    StopReason,
    TextDelta,
    ThinkingBlock,
    ThinkingDelta,
    ToolCall,
    ToolCallEvent,
    ToolMessage,
    UserMessage,
    clamp_max_tokens,
    system_with_schema,
)

ANTHROPIC_BASE_URL = "https://api.anthropic.com"
MAX_CACHE_BREAKPOINTS = 4
# The efforts at which a model of noDisabledThinkingAboveHigh refuses disabled thinking.
_ABOVE_HIGH = frozenset({"xhigh", "max"})


BLOCK_BINDING_BETA = "thinking-binding-controls-2026-08-01"
"""The beta that `thinking.block_binding` needs: without it the API answers HTTP 400."""


def request_headers(params: Mapping[str, Any]) -> dict[str, str]:
    """The extra headers of a body: the beta header when the body binds thinking blocks."""
    thinking = params.get("thinking")
    if isinstance(thinking, Mapping) and "block_binding" in thinking:
        return {"anthropic-beta": BLOCK_BINDING_BETA}
    return {}


def _forced_tool_refused(call: ChatCall, profile: DriverProfile) -> bool:
    """``always_thinks``, else the profile flag ``no_forced_tool``, else the model file list."""
    if profile.always_thinks:
        return True
    if profile.no_forced_tool is not None:
        return profile.no_forced_tool
    return lists_model(model_data().no_forced_tool, call.model)


def _disabled_thinking_refused(call: ChatCall, profile: DriverProfile) -> bool:
    """``always_thinks``, else the profile flag ``no_disabled_thinking``, else the model file
    lists, with the effort of the call."""
    if refuses_disabled_thinking(profile, call.model):
        return True
    if profile.no_disabled_thinking is False:
        return False
    above_high = model_data().no_disabled_thinking_above_high
    return call.effort in _ABOVE_HIGH and lists_model(above_high, call.model)


def _cache(ttl: CacheTtl) -> dict[str, str]:
    return {"type": "ephemeral", "ttl": "1h"} if ttl == "1h" else {"type": "ephemeral"}


def _user_content(content: str | Sequence[ContentPart]) -> Any:
    if isinstance(content, str):
        return content
    out = []
    for p in content:
        block: dict[str, Any] = (
            {
                "type": "image",
                "source": {"type": "base64", "media_type": p.media_type, "data": p.data},
            }
            if isinstance(p, ImagePart)
            else {"type": "text", "text": p.text}
        )
        if p.cache:
            block["cache_control"] = _cache(p.cache)
        out.append(block)
    return out


def _thinking_block(b: ThinkingBlock) -> dict[str, Any]:
    if b.redacted is not None:
        return {"type": "redacted_thinking", "data": b.redacted}
    return {"type": "thinking", "thinking": b.text, "signature": b.signature or ""}


def _tool_result(m: ToolMessage) -> tuple[dict[str, Any], list[Any]]:
    """The ``tool_result`` block of a tool message, and the blocks that go after the run of tool
    results. The Messages API takes only text in an error tool result (HTTP 400 "all content
    must be type `text` if `is_error` is true"), so the image parts of an error result go after
    the run."""
    after: list[Any] = []
    if isinstance(m.result, str) or not m.is_error:
        content = _user_content(m.result)
    else:
        content = _user_content([p for p in m.result if not isinstance(p, ImagePart)])
        after = _user_content([p for p in m.result if isinstance(p, ImagePart)])
    block: dict[str, Any] = {
        "type": "tool_result",
        "tool_use_id": m.tool_call_id,
        "content": content,
    }
    if m.is_error:
        block["is_error"] = True
    return block, after


def to_anthropic_messages(messages: Sequence[ChatMessage]) -> list[dict[str, Any]]:
    """Neutral messages to Messages API messages. Consecutive tool results share one message, the
    tool result blocks first. An assistant message with anthropic native content sends it as it
    is. Any other assistant message sends its anthropic thinking blocks first and drops those of
    other drivers."""
    out: list[dict[str, Any]] = []
    run: list[Any] | None = None
    results = 0
    for m in messages:
        if not isinstance(m, ToolMessage):
            run = None
        if isinstance(m, UserMessage):
            out.append({"role": "user", "content": _user_content(m.content)})
        elif isinstance(m, AssistantMessage) and m.native and m.native.driver == "anthropic":
            out.append({"role": "assistant", "content": list(m.native.content)})
        elif isinstance(m, AssistantMessage):
            blocks = [_thinking_block(b) for b in m.thinking if b.driver == "anthropic"]
            if m.content:
                blocks.append({"type": "text", "text": m.content})
            for tc in m.tool_calls:
                blocks.append(
                    {"type": "tool_use", "id": tc.id, "name": tc.name, "input": dict(tc.arguments)}
                )
            out.append({"role": "assistant", "content": blocks})
        else:
            block, after = _tool_result(m)
            if run is None:
                run, results = [], 0
                out.append({"role": "user", "content": run})
            run.insert(results, block)
            results += 1
            run.extend(after)
    return out


def build_anthropic_params(call: ChatCall, profile: DriverProfile) -> dict[str, Any]:
    """The Messages API body of a call."""
    params: dict[str, Any] = {
        "model": call.model,
        "max_tokens": clamp_max_tokens(call.max_tokens, profile.max_tokens),
        "messages": to_anthropic_messages(call.messages),
    }
    marks = sum(
        1
        for m in call.messages
        if isinstance(m, UserMessage | ToolMessage)
        for p in (m.content if isinstance(m, UserMessage) else m.result)
        if not isinstance(p, str) and p.cache
    )
    total = marks + (1 if call.system_cache else 0)
    if total > MAX_CACHE_BREAKPOINTS:
        raise LlmError(
            "invalid_request",
            f"The request has {total} cache breakpoints; the Messages API takes at most"
            f" {MAX_CACHE_BREAKPOINTS}.",
            driver="anthropic",
            profile=profile.name,
            model=call.model,
        )
    system = system_with_schema(call)
    if system:
        block: dict[str, Any] = {"type": "text", "text": system}
        if call.system_cache:
            block["cache_control"] = _cache(call.system_cache)
        params["system"] = [block]
    if call.tools:
        params["tools"] = [
            {"name": t.name, "description": t.description, "input_schema": dict(t.parameters)}
            for t in call.tools
        ]
        if call.tool_choice == "required":
            refused = _forced_tool_refused(call, profile)
            params["tool_choice"] = {"type": "auto"} if refused else {"type": "any"}
        elif call.tool_choice == "none":
            params["tool_choice"] = {"type": "none"}
    if call.thinking == "on":
        params["thinking"] = {"type": "adaptive"}
    elif call.thinking == "off" and not _disabled_thinking_refused(call, profile):
        params["thinking"] = {"type": "disabled"}
    output: dict[str, Any] = {}
    if call.effort:
        output["effort"] = call.effort
    if call.schema is not None and call.schema_mode == "bind":
        output["format"] = {"type": "json_schema", "schema": dict(call.schema.schema)}
    if output:
        params["output_config"] = output
    options = merged_options(profile, call.provider_options, "anthropic", call.profile_options)
    return dict(without_omit({**params, **options}))


def _stop(reason: str | None) -> StopReason:
    if reason == "tool_use":
        return "tool_use"
    if reason == "max_tokens":
        return "max_tokens"
    if reason in ("end_turn", "stop_sequence"):
        return "end"
    if reason == "refusal":
        return "refusal"
    return "other"


def _usage(u: Mapping[str, Any] | None) -> Usage:
    u = u or {}
    details = u.get("output_tokens_details") or {}
    return Usage(
        input_tokens=u.get("input_tokens"),
        output_tokens=u.get("output_tokens"),
        cache_read_tokens=u.get("cache_read_input_tokens"),
        cache_write_tokens=u.get("cache_creation_input_tokens"),
        thinking_tokens=details.get("thinking_tokens"),
        cache_write_1h_tokens=(u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens"),
    )


def thinking_of(block: Mapping[str, Any]) -> ThinkingBlock | None:
    """The ThinkingBlock of a ``thinking`` or ``redacted_thinking`` content block, else None."""
    if block.get("type") == "thinking":
        return ThinkingBlock(
            "anthropic", block.get("thinking") or "", block.get("signature") or None
        )
    if block.get("type") == "redacted_thinking":
        return ThinkingBlock("anthropic", redacted=block.get("data") or "")
    return None


def parse_anthropic_message(res: Mapping[str, Any], requested: str) -> ChatResult:
    """A Messages API response (as a dict) to a ChatResult. Thinking blocks carry no answer text
    and go to ``thinking``. Every content block goes to ``native`` as it came."""
    text = ""
    calls: list[ToolCall] = []
    thinking: list[ThinkingBlock] = []
    content = list(res.get("content") or [])
    for block in content:
        if block.get("type") == "text":
            text += block.get("text", "")
        elif block.get("type") == "tool_use":
            args = copy.deepcopy(block.get("input") or {})
            calls.append(ToolCall(block["id"], block["name"], args))
        elif (found := thinking_of(block)) is not None:
            thinking.append(found)
    meta: dict[str, Any] = {"id": res.get("id")}
    if res.get("stop_details"):
        meta["stopDetails"] = res["stop_details"]
    return ChatResult(
        text.strip(),
        calls,
        _stop(res.get("stop_reason")),
        _usage(res.get("usage")),
        res.get("model") or requested,
        {"anthropic": meta},
        thinking,
        NativeContent("anthropic", content),
    )


def map_anthropic_error(err: BaseException, profile: str, model: str | None = None) -> LlmError:
    """An SDK error to an LlmError. A billing error goes to the next link, whatever its status."""
    if isinstance(err, LlmError):
        return err
    if isinstance(err, anthropic.APITimeoutError):
        return LlmError(
            "timeout",
            f"anthropic did not answer in time: {err}",
            driver="anthropic",
            profile=profile,
            model=model,
        )
    if isinstance(err, anthropic.APIConnectionError):
        return LlmError(
            "network",
            f"anthropic could not be reached: {err}",
            driver="anthropic",
            profile=profile,
            model=model,
        )
    if isinstance(err, anthropic.APIStatusError):
        body = json.dumps(err.body) if err.body is not None else ""
        kind = "billing" if err.type == "billing_error" else kind_of_status(err.status_code, body)
        return LlmError(
            kind,
            f"anthropic answered HTTP {err.status_code}: {err.api_message or err.message}",
            status=err.status_code,
            retry_after_ms=retry_after_ms_of(dict(err.response.headers)),
            driver="anthropic",
            profile=profile,
            model=model,
        )
    return as_llm_error(err, driver="anthropic", profile=profile, model=model)


def _join_delta(block: dict[str, Any], delta: Mapping[str, Any]) -> None:
    """Joins a text, thinking, signature or citations delta of a stream into its content block."""
    if delta.get("type") == "citations_delta":
        block["citations"] = [*(block.get("citations") or []), delta["citation"]]
    for kind, name in (
        ("text_delta", "text"),
        ("thinking_delta", "thinking"),
        ("signature_delta", "signature"),
    ):
        if delta.get("type") == kind:
            block[name] = (block.get(name) or "") + delta[name]


class AnthropicChatDriver(BaseDriver):
    """The Messages API chat driver. One instance serves one profile. The SDK does no retries."""

    def __init__(self, profile: DriverProfile) -> None:
        super().__init__(
            "anthropic", CHAT_SPEC_VERSION, [TOOLS, VISION, SCHEMA, STREAM, THINKING, CACHE, MODELS]
        )
        self.profile = profile

    def _client(self, api_key: str | None, model: str | None = None) -> anthropic.AsyncAnthropic:
        if not api_key:
            raise LlmError(
                "config",
                f'Profile "{self.profile.name}" has no API key: set its keyRef.',
                driver="anthropic",
                profile=self.profile.name,
                model=model,
            )
        kwargs: dict[str, Any] = {}
        if self.profile.sdk_transport is not None:
            kwargs["http_client"] = anthropic.DefaultAsyncHttpxClient(
                transport=self.profile.sdk_transport
            )
        return anthropic.AsyncAnthropic(
            api_key=api_key,
            base_url=self.profile.base_url or ANTHROPIC_BASE_URL,
            max_retries=0,
            timeout=self.profile.timeout_ms / 1000,
            **kwargs,
        )

    async def chat(self, call: ChatCall) -> ChatResult:
        try:
            params = build_anthropic_params(call, self.profile)
            res = await cast(Any, self._client(call.api_key, call.model).messages).create(
                **params, extra_headers=request_headers(params)
            )
        except Exception as exc:
            raise map_anthropic_error(exc, self.profile.name, call.model) from exc
        return parse_anthropic_message(res.model_dump(exclude_unset=True), call.model)

    async def stream(self, call: ChatCall) -> AsyncIterator[ChatEvent]:
        try:
            params = {**build_anthropic_params(call, self.profile), "stream": True}
            events = await cast(Any, self._client(call.api_key, call.model).messages).create(
                **params, extra_headers=request_headers(params)
            )
        except Exception as exc:
            raise map_anthropic_error(exc, self.profile.name, call.model) from exc
        text, model, rid, stop = "", call.model, "", None
        usage: dict[str, Any] = {}
        calls: list[ToolCall] = []
        # The content blocks by index, and the JSON text of the input of each block.
        blocks: dict[int, dict[str, Any]] = {}
        inputs: dict[int, str] = {}
        try:
            async for raw in events:
                e = raw.model_dump(exclude_unset=True)
                kind = e.get("type")
                if kind == "message_start":
                    message = e.get("message") or {}
                    model = message.get("model") or model
                    rid = message.get("id") or rid
                    usage = dict(message.get("usage") or {})
                elif kind == "content_block_start":
                    blocks[e["index"]] = dict(e.get("content_block") or {})
                elif kind == "content_block_delta":
                    delta = e.get("delta") or {}
                    _join_delta(blocks.get(e["index"], {}), delta)
                    if delta.get("type") == "text_delta":
                        text += delta["text"]
                        yield TextDelta(delta["text"])
                    elif delta.get("type") == "thinking_delta":
                        yield ThinkingDelta(delta["thinking"])
                    elif delta.get("type") == "input_json_delta":
                        part = delta.get("partial_json", "")
                        inputs[e["index"]] = inputs.get(e["index"], "") + part
                elif kind == "content_block_stop" and e.get("index") in blocks:
                    block = blocks[e["index"]]
                    if e["index"] in inputs:
                        block["input"] = self._args(inputs.pop(e["index"]), call.model)
                    if block.get("type") == "tool_use":
                        args = copy.deepcopy(block.get("input") or {})
                        tc = ToolCall(block["id"], block["name"], args)
                        calls.append(tc)
                        yield ToolCallEvent(tc)
                elif kind == "message_delta":
                    stop = (e.get("delta") or {}).get("stop_reason") or stop
                    usage.update({k: v for k, v in (e.get("usage") or {}).items() if v is not None})
        except LlmError:
            raise
        except Exception as exc:
            raise map_anthropic_error(exc, self.profile.name, call.model) from exc
        content = [blocks[i] for i in sorted(blocks)]
        yield Finish(
            ChatResult(
                text.strip(),
                calls,
                _stop(stop),
                _usage(usage),
                model,
                {"anthropic": {"id": rid}},
                [found for b in content if (found := thinking_of(b)) is not None],
                NativeContent("anthropic", content),
            )
        )

    def _args(self, raw: str, model: str) -> dict[str, Any]:
        if not raw.strip():
            return {}
        try:
            return dict(json.loads(raw))
        except ValueError as exc:
            raise LlmError(
                "malformed",
                f"anthropic streamed tool arguments that are not JSON: {raw[:200]}",
                driver="anthropic",
                profile=self.profile.name,
                model=model,
            ) from exc

    async def list_models(self, *, api_key: str | None = None) -> list[str]:
        try:
            page = await self._client(api_key).models.list(limit=100)
            return [m.id async for m in page]
        except Exception as exc:
            raise map_anthropic_error(exc, self.profile.name) from exc

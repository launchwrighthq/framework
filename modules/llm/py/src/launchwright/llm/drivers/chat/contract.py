"""The chat driver kind: messages, tools, vision, a JSON schema, streaming, thinking, cache."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol, runtime_checkable

from ...services.errors import LlmError
from ...services.types import ProfileOptions, ProviderMetadata, ProviderOptions, Usage

CHAT_SPEC_VERSION = "2"
"""The version of the ChatDriver interface. A breaking change bumps it. Version 2: a tool result
can be a list of parts with an error flag, and messages and results carry thinking blocks. The
optional native content of a result and a message needs no new version."""

TOOLS, VISION, SCHEMA, STREAM, THINKING, CACHE, MODELS = (
    "tools", "vision", "schema", "stream", "thinking", "cache", "models",
)  # fmt: skip

type CacheTtl = Literal["5m", "1h"]
type Effort = Literal["low", "medium", "high", "xhigh", "max"]
type StopReason = Literal["end", "tool_use", "max_tokens", "refusal", "other"]


@dataclass(frozen=True)
class TextPart:
    text: str
    cache: CacheTtl | None = None


@dataclass(frozen=True)
class ImagePart:
    """An image as base64 without a ``data:`` prefix."""

    media_type: str
    data: str
    cache: CacheTtl | None = None


type ContentPart = TextPart | ImagePart


@dataclass(frozen=True)
class ToolDef:
    name: str
    description: str
    parameters: Mapping[str, Any]


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: Mapping[str, Any]


@dataclass(frozen=True)
class ThinkingBlock:
    """A thinking block of an answer. ``driver`` names the driver that wrote it, and only that
    driver sends it back. ``redacted`` holds the encrypted data of a redacted block."""

    driver: str
    text: str = ""
    signature: str | None = None
    redacted: str | None = None


@dataclass(frozen=True)
class NativeContent:
    """The content blocks of an answer as the provider sent them, in order. Only the driver named
    ``driver`` sends them back, unchanged. Another driver rebuilds the turn from its fields."""

    driver: str
    content: Sequence[Any]


@dataclass(frozen=True)
class UserMessage:
    content: str | Sequence[ContentPart]


@dataclass(frozen=True)
class AssistantMessage:
    content: str = ""
    tool_calls: Sequence[ToolCall] = ()
    thinking: Sequence[ThinkingBlock] = ()
    native: NativeContent | None = None


@dataclass(frozen=True)
class ToolMessage:
    """The result of one tool call. ``is_error`` marks a call that the tool refused or failed."""

    tool_call_id: str
    name: str
    result: str | Sequence[ContentPart]
    is_error: bool = False


type ChatMessage = UserMessage | AssistantMessage | ToolMessage


@dataclass(frozen=True)
class AnswerSchema:
    schema: Mapping[str, Any]
    name: str | None = None


@dataclass
class ChatCall:
    """One chat call to one driver. The service fills ``model``, ``api_key`` and the limits."""

    model: str
    messages: Sequence[ChatMessage]
    api_key: str | None = None
    system: str | None = None
    system_cache: CacheTtl | None = None
    tools: Sequence[ToolDef] = ()
    tool_choice: Literal["auto", "required", "none"] | None = None
    max_tokens: int | None = None
    temperature: float | None = None
    schema: AnswerSchema | None = None
    schema_mode: Literal["bind", "prompt"] | None = None
    thinking: Literal["auto", "on", "off"] | None = None
    effort: Effort | None = None
    provider_options: ProviderOptions = field(default_factory=dict)
    profile_options: ProfileOptions = field(default_factory=dict)


@dataclass
class ChatResult:
    text: str
    tool_calls: list[ToolCall]
    stop_reason: StopReason
    usage: Usage
    model: str
    provider_metadata: ProviderMetadata = field(default_factory=dict)
    thinking: list[ThinkingBlock] = field(default_factory=list)
    native: NativeContent | None = None


@dataclass(frozen=True)
class TextDelta:
    delta: str
    type: Literal["text"] = "text"


@dataclass(frozen=True)
class ThinkingDelta:
    delta: str
    type: Literal["thinking"] = "thinking"


@dataclass(frozen=True)
class ToolCallEvent:
    call: ToolCall
    type: Literal["tool-call"] = "tool-call"


@dataclass(frozen=True)
class Finish:
    result: ChatResult
    type: Literal["finish"] = "finish"


type ChatEvent = TextDelta | ThinkingDelta | ToolCallEvent | Finish


@runtime_checkable
class ChatDriver(Protocol):
    """A chat driver. One instance serves one profile. It raises LlmError and never retries."""

    name: str
    spec_version: str
    capabilities: frozenset[str]

    def supports(self, cap: str) -> bool: ...

    async def chat(self, call: ChatCall) -> ChatResult: ...

    def stream(self, call: ChatCall) -> AsyncIterator[ChatEvent]:
        """Needs ``stream``. The text deltas joined equal the finish text before the strip."""
        ...

    async def list_models(self, *, api_key: str | None = None) -> list[str]:
        """Needs ``models``."""
        ...


def schema_instruction(schema: AnswerSchema) -> str:
    """The schema instruction for a provider that does not bind the schema. Same text in TS."""
    compact = json.dumps(schema.schema, separators=(",", ":"))
    return (
        "Answer with one JSON value only, no prose and no code fence."
        f" It must match this JSON schema:\n{compact}"
    )


def system_with_schema(call: ChatCall) -> str | None:
    """The system prompt with the schema instruction, for ``schema_mode='prompt'``."""
    if call.schema is None or call.schema_mode == "bind":
        return call.system
    instruction = schema_instruction(call.schema)
    return f"{call.system}\n\n{instruction}" if call.system else instruction


MAX_TOKENS_DEFAULT = 4096
"""The ``max_tokens`` of a call when neither the request nor its profile sets one: the default of
``llm.maxTokensDefault``."""


def clamp_max_tokens(
    requested: int | None, cap: int | None, fallback: int = MAX_TOKENS_DEFAULT
) -> int:
    """The request value capped by the profile, or the profile value, or ``fallback``."""
    if requested is None:
        return cap if cap is not None else fallback
    return requested if cap is None else min(requested, cap)


def user_text(call: ChatCall) -> str:
    """All the text of the user messages, for the contract markers."""
    parts: list[str] = []
    for m in call.messages:
        if isinstance(m, UserMessage):
            if isinstance(m.content, str):
                parts.append(m.content)
            else:
                parts.extend(p.text for p in m.content if isinstance(p, TextPart))
    return "\n".join(parts)


class _Wrapped(Protocol):
    @property
    def result(self) -> ChatResult: ...


def assistant_message(result: ChatResult | _Wrapped) -> AssistantMessage:
    """The assistant turn of an answer for the next request: the text, the tool calls, the
    thinking blocks and the native content. Takes a driver result or the result of
    ``LlmManager.chat``."""
    r = result if isinstance(result, ChatResult) else result.result
    return AssistantMessage(r.text, list(r.tool_calls), list(r.thinking), r.native)


def tool_text(result: str | Sequence[ContentPart]) -> str:
    """The text of a tool result: the text parts joined by a blank line."""
    if isinstance(result, str):
        return result
    return "\n\n".join(p.text for p in result if isinstance(p, TextPart))


def tool_images(result: str | Sequence[ContentPart]) -> list[ImagePart]:
    """The image parts of a tool result, in order."""
    return [] if isinstance(result, str) else [p for p in result if isinstance(p, ImagePart)]


def split_tool_images(messages: Sequence[ChatMessage]) -> list[ChatMessage]:
    """The messages with one user message of images after each run of tool results, for a
    provider that takes no image in a tool result. A run with no image gets no user message."""
    out: list[ChatMessage] = []
    pending: list[ContentPart] = []
    for m in messages:
        if pending and not isinstance(m, ToolMessage):
            out.append(UserMessage(pending))
            pending = []
        out.append(m)
        if isinstance(m, ToolMessage):
            pending += tool_images(m.result)
    if pending:
        out.append(UserMessage(pending))
    return out


def refuse_tool_images(
    call: ChatCall, capabilities: frozenset[str], driver: str, profile: str | None = None
) -> None:
    """Raises ``unsupported`` for a tool result with an image when the driver has no ``vision``."""
    if VISION in capabilities:
        return
    if any(isinstance(m, ToolMessage) and tool_images(m.result) for m in call.messages):
        raise LlmError(
            "unsupported",
            f'Driver "{driver}" has no vision support, and a tool result holds an image.',
            driver=driver,
            profile=profile,
            model=call.model,
        )

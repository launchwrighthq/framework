"""A chat request of the llm service: its driver call on one link, and the check of each answer."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from typing import Any, Literal

from ..drivers.chat.contract import (
    AnswerSchema,
    CacheTtl,
    ChatCall,
    ChatMessage,
    ChatResult,
    Effort,
    ImagePart,
    TextPart,
    ToolDef,
    ToolMessage,
    UserMessage,
    tool_text,
)
from .attempt_types import AcceptRaised, Attempt
from .errors import LlmError
from .policies import AnswerCheckInput, LlmPolicies
from .prompts import Rendered
from .types import ProfileOptions, ProviderOptions

type Accept = Callable[[ChatResult, Any], str | None]
"""The answer check of a chat request: None accepts, a string rejects with that reason."""


@dataclass
class ChatRequest:
    """A chat request. ``prompt`` is a rendered prompt file: its system message is the system
    prompt (unless ``system`` is set), its user messages come first, its schema is the answer
    schema (unless ``schema`` is set), and the ledger records its name and hash.

    ``profile_options`` is keyed by profile name. Each link gets only the options of its own
    profile, merged after ``provider_options``. The value ``OMIT`` removes a key from the body.

    ``accept`` checks each answer after the built-in checks, with the parsed JSON of a schema
    answer. A string rejects the answer (kind ``rejected``) and the next link runs. An error that
    it raises ends the call unchanged. ``stream`` refuses a request with ``accept``."""

    messages: Sequence[ChatMessage] = ()
    system: str | None = None
    system_cache: CacheTtl | None = None
    prompt: Rendered | None = None
    tools: Sequence[ToolDef] = ()
    tool_choice: Literal["auto", "required", "none"] | None = None
    max_tokens: int | None = None
    temperature: float | None = None
    schema: AnswerSchema | None = None
    thinking: Literal["auto", "on", "off"] | None = None
    effort: Effort | None = None
    provider_options: ProviderOptions = field(default_factory=dict)
    profile_options: ProfileOptions = field(default_factory=dict)
    accept: Accept | None = None


def assemble(req: ChatRequest) -> tuple[str | None, list[ChatMessage], AnswerSchema | None]:
    """The system prompt, messages and schema of a request, with a rendered prompt applied."""
    rendered = req.prompt.messages if req.prompt is not None else ()
    prompt_system = "\n\n".join(str(m["content"]) for m in rendered if m["role"] == "system")
    system = req.system if req.system is not None else (prompt_system or None)
    messages: list[ChatMessage] = [
        UserMessage(str(m["content"])) for m in rendered if m["role"] == "user"
    ]
    messages += list(req.messages)
    schema = req.schema
    if schema is None and req.prompt is not None and req.prompt.schema is not None:
        schema = AnswerSchema(
            dict(req.prompt.schema), req.prompt.name.split("/")[-1].replace("-", "_")
        )
    return system, messages, schema


def request_chars(system: str | None, messages: Sequence[ChatMessage]) -> int:
    n = len(system or "")
    for m in messages:
        if isinstance(m, ToolMessage):
            n += len(tool_text(m.result))
        elif isinstance(m, UserMessage):
            n += (
                len(m.content)
                if isinstance(m.content, str)
                else sum(len(p.text) for p in m.content if isinstance(p, TextPart))
            )
        else:
            n += len(m.content)
    return n


def _without_cache(messages: list[ChatMessage]) -> list[ChatMessage]:
    """The messages with no cache mark on a part of a user message."""
    return [
        UserMessage(
            [
                replace(p, cache=None) if isinstance(p, TextPart | ImagePart) else p
                for p in m.content
            ]
        )
        if isinstance(m, UserMessage) and not isinstance(m.content, str)
        else m
        for m in messages
    ]


def chat_call(req: ChatRequest, a: Attempt, max_tokens: int | None) -> ChatCall:
    """The driver call of a chat request on one link, with the route flags and the profile
    applied. ``max_tokens`` comes from ``MaxTokensDefault.of``."""
    flags = set(a.link.flags)
    system, messages, schema = assemble(req)
    thinking = req.thinking
    if "nothink" in flags:
        thinking = "off"
    if "think" in flags:
        thinking = "on"
    no_cache = "nocache" in flags
    return ChatCall(
        model=a.model,
        messages=_without_cache(messages) if no_cache else messages,
        api_key=a.api_key,
        system=system,
        system_cache=None if no_cache else req.system_cache,
        tools=req.tools,
        tool_choice=req.tool_choice,
        max_tokens=max_tokens,
        temperature=None if "notemp" in flags else req.temperature,
        schema=schema,
        schema_mode=("bind" if a.profile.binds_schema and "json" not in flags else "prompt")
        if schema is not None
        else None,
        thinking=thinking,
        effort=req.effort,
        provider_options=req.provider_options,
        profile_options=req.profile_options,
    )


def check_chat(
    policies: LlmPolicies,
    value: tuple[ChatResult, ChatCall],
    a: Attempt,
    accept: Accept | None,
    on_truncated: Literal["fail", "accept"] | None = None,
) -> tuple[ChatResult, Any]:
    """Checks a chat answer: an answer that stops at ``max_tokens`` fails as ``truncated`` unless
    ``on_truncated`` is ``accept``. Then the answer check policy runs (by default a refusal, a
    blank answer and a schema answer that is not JSON fail), and then ``accept`` decides. Gives
    the answer and its parsed JSON."""
    result, call = value
    driver, profile, model = a.profile.driver, a.profile.name, a.model
    if result.stop_reason == "max_tokens" and on_truncated != "accept":
        cut = "The answer stopped at the max_tokens limit."
        raise LlmError("truncated", cut, driver=driver, profile=profile, model=model)
    parsed = policies.answer_check(AnswerCheckInput(result, call, driver, profile, model))
    if accept is not None:
        try:
            reason = accept(result, parsed)
        except Exception as exc:
            raise AcceptRaised(exc) from exc
        if isinstance(reason, str):
            why = reason[:200] if reason else "rejected by the answer check"
            raise LlmError(
                "rejected",
                f"The answer check rejected the answer: {why}",
                driver=driver,
                profile=profile,
                model=model,
                code="llm.answer.rejected",
            )
    return result, parsed

"""Profiles from settings, and the driver factories by driver name."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from ..drivers.chat.anthropic import AnthropicChatDriver
from ..drivers.chat.contract import ChatDriver
from ..drivers.chat.fake import FakeChatDriver
from ..drivers.chat.gemini import GeminiChatDriver
from ..drivers.chat.llama_cpp import LlamaCppChatDriver
from ..drivers.chat.openai import OpenAiChatDriver
from ..drivers.chat.openai_compatible import KNOWN_HOSTS, OpenAiCompatibleChatDriver
from ..settings import ProfileSettings
from .types import DriverProfile


@dataclass
class DriverFactories:
    """The chat driver of one driver name. None means the name has no chat."""

    chat: Callable[[DriverProfile], ChatDriver] | None = None


def builtin_drivers() -> dict[str, DriverFactories]:
    """The built-in drivers. ``LlmManager.extend`` adds or replaces one."""
    return {
        "anthropic": DriverFactories(chat=AnthropicChatDriver),
        "openai": DriverFactories(chat=OpenAiChatDriver),
        "openai-compatible": DriverFactories(chat=OpenAiCompatibleChatDriver),
        "gemini": DriverFactories(chat=GeminiChatDriver),
        "llama-cpp": DriverFactories(chat=LlamaCppChatDriver),
        "fake": DriverFactories(chat=lambda p: FakeChatDriver()),
    }


_BINDS_SCHEMA = {"anthropic", "openai", "gemini", "fake", "llama-cpp"}


@dataclass
class Profile(DriverProfile):
    """A profile with its defaults applied."""

    driver: str = ""
    key_ref: str | None = None
    default_model: str | None = None
    max_inflight: int | None = None


def build_profile(
    name: str, cfg: ProfileSettings, transport: Any = None, sdk_transport: Any = None
) -> Profile:
    """A profile from settings. The same defaults as TS: a known host's base URL for an
    openai-compatible profile named deepseek, groq or openrouter; ``binds_schema`` per driver."""
    base_url = cfg.base_url or (
        KNOWN_HOSTS.get(name) if cfg.driver == "openai-compatible" else None
    )
    return Profile(
        name=name,
        timeout_ms=cfg.timeout_ms,
        base_url=base_url,
        max_tokens=cfg.max_tokens,
        binds_schema=cfg.binds_schema
        if cfg.binds_schema is not None
        else cfg.driver in _BINDS_SCHEMA,
        always_thinks=cfg.always_thinks,
        no_temperature=cfg.no_temperature,
        no_forced_tool=cfg.no_forced_tool,
        no_disabled_thinking=cfg.no_disabled_thinking,
        provider_options=cfg.provider_options,
        transport=transport,
        sdk_transport=sdk_transport,
        driver=cfg.driver,
        key_ref=cfg.key_ref,
        default_model=cfg.default_model,
        max_inflight=cfg.max_inflight,
    )

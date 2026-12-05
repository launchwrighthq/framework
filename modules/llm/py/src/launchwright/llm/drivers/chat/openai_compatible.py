"""The openai-compatible chat driver: any /chat/completions host (deepseek, groq, openrouter,
LiteLLM, ollama, vLLM). It needs a base URL; KNOWN_HOSTS gives one by profile name."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from ...services.errors import LlmError
from ...services.types import DriverProfile
from .contract import ChatCall
from .openai import OpenAiChatDriver

KNOWN_HOSTS = {
    "deepseek": "https://api.deepseek.com",
    "groq": "https://api.groq.com/openai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
}


class OpenAiCompatibleChatDriver(OpenAiChatDriver):
    """``max_tokens`` in place of ``max_completion_tokens``; thinking per host (deepseek
    ``thinking``, openrouter ``reasoning``, any other host ``reasoning_effort`` for an effort);
    no Responses API."""

    def __init__(self, profile: DriverProfile) -> None:
        if not profile.base_url:
            raise LlmError(
                "config",
                f'Profile "{profile.name}" needs baseUrl.',
                driver="openai-compatible",
                profile=profile.name,
                key="baseUrl",
                code="llm.config",
            )
        super().__init__(profile, "openai-compatible")

    def max_tokens_field(self) -> str:
        return "max_tokens"

    def thinking_fields(self, call: ChatCall) -> dict[str, Any]:
        host = urlparse(self.base_url()).netloc
        if "deepseek" in host:
            if call.thinking == "off":
                return {"thinking": {"type": "disabled"}}
            if call.thinking == "on" or call.effort:
                return {"thinking": {"type": "enabled"}}
            return {}
        if "openrouter" in host:
            if call.thinking == "off":
                return {"reasoning": {"enabled": False}}
            if call.effort:
                return {
                    "reasoning": {
                        "effort": "high" if call.effort in ("xhigh", "max") else call.effort
                    }
                }
            if call.thinking == "on":
                return {"reasoning": {"enabled": True}}
            return {}
        return {"reasoning_effort": call.effort} if call.effort else {}

    def options(self, call: ChatCall) -> dict[str, Any]:
        return {k: v for k, v in super().options(call).items() if k != "api"}

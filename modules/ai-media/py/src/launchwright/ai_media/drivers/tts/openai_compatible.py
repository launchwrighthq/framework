"""The ``openai-compatible`` tts driver: ``POST <baseUrl>/audio/speech``.

OpenAI, Kokoro-FastAPI, vLLM-Omni and SGLang-Omni speech servers take this call. OpenAI does
not take a language. A server that does gets it in ``language`` when ``sendLanguage = true``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import httpx
from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing, output_invalid
from launchwright.ai_media.services.http import HttpApi, bearer
from launchwright.ai_media.services.inputs import MediaInput, require_text
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import AUDIO_FORMATS, TTS_SPEC_VERSION, AudioFormat, check_format


class OpenAiTtsConfig(DriverConfig):
    """Config of the ``openai-compatible`` tts driver. ``baseUrl`` ends with ``/v1``."""

    base_url: str = Field(min_length=1)
    api_key: str | None = Field(default=None, min_length=1)
    model: str = Field(default="gpt-4o-mini-tts", min_length=1)
    timeout: float = Field(default=300.0, gt=0)
    send_language: bool = False


class OpenAiCompatibleTtsDriver(BaseDriver):
    """Text to speech over the OpenAI speech API. It has no voice clone."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        super().__init__("openai-compatible", TTS_SPEC_VERSION, [])
        config = OpenAiTtsConfig.model_validate(dict(cfg or {}))
        self.model = config.model
        self.send_language = config.send_language
        self.api = HttpApi(
            self.name,
            config.base_url,
            headers=bearer(config.api_key),
            timeout=config.timeout,
            client=client,
        )

    def synthesize(
        self,
        text: str,
        *,
        voice: str,
        language: str,
        model: str | None = None,
        audio_format: AudioFormat = "mp3",
        options: Mapping[str, Any] | None = None,
    ) -> bytes:
        spoken = require_text("tts", "text", text)
        require_text("tts", "voice", voice)
        check_format(self.name, audio_format, AUDIO_FORMATS)
        body: dict[str, Any] = {
            "model": model or self.model,
            "input": spoken,
            "voice": voice,
            "response_format": audio_format,
            **dict(options or {}),
        }
        if self.send_language:
            body["language"] = language
        audio = self.api.request("POST", "audio/speech", json=body).content
        if not audio:
            raise output_invalid("tts", self.name, "the audio body is empty")
        return audio

    def clone_voice(
        self, name: str, samples: Sequence[MediaInput], *, description: str | None = None
    ) -> str:
        raise capability_missing("tts", self.name, "clone")

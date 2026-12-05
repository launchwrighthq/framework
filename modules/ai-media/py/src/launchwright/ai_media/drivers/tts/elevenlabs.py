"""The ``elevenlabs`` tts driver: the ElevenLabs text to speech and instant voice clone API."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any
from urllib.parse import quote

import httpx
from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import input_empty, output_invalid
from launchwright.ai_media.services.http import HttpApi
from launchwright.ai_media.services.inputs import MediaInput, read_media, require_text
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import TTS_SPEC_VERSION, AudioFormat, check_format

#: The ElevenLabs ``output_format`` of each audio format.
OUTPUT_FORMATS: dict[str, str] = {
    "mp3": "mp3_44100_128",
    "wav": "wav_44100",
    "pcm": "pcm_44100",
    "opus": "opus_48000_128",
}


class ElevenLabsConfig(DriverConfig):
    """Config of the ``elevenlabs`` driver. ``apiKey`` is a secret."""

    api_key: str = Field(min_length=1)
    base_url: str = Field(default="https://api.elevenlabs.io/v1", min_length=1)
    model: str = Field(default="eleven_multilingual_v2", min_length=1)
    timeout: float = Field(default=300.0, gt=0)
    voice_settings: dict[str, Any] | None = None


class ElevenLabsTtsDriver(BaseDriver):
    """Text to speech and voice clone over the ElevenLabs API."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        super().__init__("elevenlabs", TTS_SPEC_VERSION, ["clone"])
        config = ElevenLabsConfig.model_validate(dict(cfg or {}))
        self.model = config.model
        self.voice_settings = config.voice_settings
        self.api = HttpApi(
            self.name,
            config.base_url,
            headers={"xi-api-key": config.api_key},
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
        voice_id = require_text("tts", "voice", voice)
        check_format(self.name, audio_format, tuple(OUTPUT_FORMATS))
        body: dict[str, Any] = {
            "text": spoken,
            "model_id": model or self.model,
            "language_code": language,
            **dict(options or {}),
        }
        if self.voice_settings is not None:
            body.setdefault("voice_settings", self.voice_settings)
        audio = self.api.request(
            "POST",
            f"text-to-speech/{quote(voice_id, safe='')}",
            json=body,
            params={"output_format": OUTPUT_FORMATS[audio_format]},
        ).content
        if not audio:
            raise output_invalid("tts", self.name, "the audio body is empty")
        return audio

    def clone_voice(
        self, name: str, samples: Sequence[MediaInput], *, description: str | None = None
    ) -> str:
        label = require_text("tts", "voice name", name)
        if not samples:
            raise input_empty("tts", "voice sample")
        files = [("files", read_media("tts", s)[::-1]) for s in samples]
        form = {"name": label, **({"description": description} if description else {})}
        body = self.api.json("POST", "voices/add", data=form, files=files)
        voice_id = body.get("voice_id") if isinstance(body, Mapping) else None
        if not isinstance(voice_id, str) or not voice_id:
            raise output_invalid("tts", self.name, "the body has no 'voice_id'")
        return voice_id

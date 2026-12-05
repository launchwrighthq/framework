"""The ``fake`` tts driver: a short silent WAV, or marked bytes for the other formats."""

from __future__ import annotations

import hashlib
import io
import wave
from collections.abc import Mapping, Sequence
from typing import Any

from launchwright.ai_media.services.errors import input_empty
from launchwright.ai_media.services.inputs import MediaInput, read_media, require_text
from launchwright.kernel import BaseDriver

from .contract import AUDIO_FORMATS, TTS_SPEC_VERSION, AudioFormat, check_format

SAMPLE_RATE = 16000


def silent_wav(seconds: float) -> bytes:
    """A mono 16-bit WAV of silence."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(SAMPLE_RATE)
        out.writeframes(b"\x00\x00" * int(SAMPLE_RATE * seconds))
    return buffer.getvalue()


class FakeTtsDriver(BaseDriver):
    """Records each call in ``calls``. The length of the audio follows the length of the text."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", TTS_SPEC_VERSION, ["clone"])
        self.calls: list[dict[str, Any]] = []
        self.voices: dict[str, str] = {}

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
        self.calls.append({"text": spoken, "voice": voice, "language": language, "model": model})
        seconds = min(10.0, 0.05 * len(spoken))
        if audio_format == "wav":
            return silent_wav(seconds)
        digest = hashlib.sha256(f"{voice}\0{language}\0{spoken}".encode()).digest()
        return f"FAKE-{audio_format.upper()}:".encode() + digest

    def clone_voice(
        self, name: str, samples: Sequence[MediaInput], *, description: str | None = None
    ) -> str:
        label = require_text("tts", "voice name", name)
        if not samples:
            raise input_empty("tts", "voice sample")
        digest = hashlib.sha256(label.encode())
        for sample in samples:
            digest.update(read_media("tts", sample)[0])
        voice_id = f"fake-voice-{digest.hexdigest()[:12]}"
        self.voices[voice_id] = label
        return voice_id

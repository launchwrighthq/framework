"""The ``tts`` driver kind: text to speech, and voice clone as a capability."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Literal, Protocol, runtime_checkable

from launchwright.ai_media.services.inputs import MediaInput
from launchwright.kernel import Driver, LaunchwrightError

TTS_SPEC_VERSION = "1"

#: ``clone``: ``clone_voice`` makes a new voice from audio samples.
CAPABILITIES = frozenset({"clone"})

AudioFormat = Literal["mp3", "wav", "opus", "flac", "pcm"]
AUDIO_FORMATS: tuple[AudioFormat, ...] = ("mp3", "wav", "opus", "flac", "pcm")


@runtime_checkable
class TtsDriver(Driver, Protocol):
    """Text to speech. ``voice`` is a voice id of the engine. The result is the audio file."""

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
        """Raise ``ai-media.input.empty`` for a blank text or voice."""
        ...

    def clone_voice(
        self, name: str, samples: Sequence[MediaInput], *, description: str | None = None
    ) -> str:
        """Make a voice from samples and give its id. Needs the capability ``clone``."""
        ...


def check_format(driver: str, audio_format: str, known: Sequence[str]) -> None:
    """Raise ``ai-media.tts.format`` for a format that the driver cannot give."""
    if audio_format not in known:
        raise LaunchwrightError(
            "ai-media.tts.format",
            f"tts driver '{driver}' cannot give the audio format '{audio_format}'",
            context={"driver": driver, "format": audio_format, "known": list(known)},
        )

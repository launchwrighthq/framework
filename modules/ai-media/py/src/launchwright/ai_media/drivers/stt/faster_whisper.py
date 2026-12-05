"""The ``faster-whisper`` stt driver: CTranslate2 Whisper in this process.

It needs the extra ``launchwright-ai-media[whisper]``. The package loads on the first call,
not at import, and each model loads once per driver.
"""

from __future__ import annotations

import io
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.extras import import_extra
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import STT_SPEC_VERSION, Segment, Transcript, Word, join_text

#: ``(model name, config) -> a faster_whisper.WhisperModel`` or an object of the same shape.
ModelFactory = Callable[[str, "FasterWhisperConfig"], Any]


class FasterWhisperConfig(DriverConfig):
    """Config of the ``faster-whisper`` driver."""

    model: str = Field(default="large-v3", min_length=1)
    device: str = "auto"
    compute_type: str = "default"
    beam_size: int = Field(default=5, gt=0)
    vad_filter: bool = True
    download_root: str | None = None


def load_whisper_model(name: str, config: FasterWhisperConfig) -> Any:
    """Build a ``faster_whisper.WhisperModel``. Raise ``ai-media.extra.missing`` without it."""
    install = "pip install 'launchwright-ai-media[whisper]'"
    module = import_extra("faster-whisper", "faster_whisper", install, extra="whisper")
    return module.WhisperModel(
        name,
        device=config.device,
        compute_type=config.compute_type,
        download_root=config.download_root,
    )


def _word(raw: Any) -> Word:
    return Word(
        text=str(raw.word).strip(),
        start=float(raw.start),
        end=float(raw.end),
        probability=float(raw.probability) if raw.probability is not None else None,
    )


class FasterWhisperDriver(BaseDriver):
    """Speech to text with faster-whisper. ``model_factory`` replaces the model loader."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, model_factory: ModelFactory | None = None
    ) -> None:
        super().__init__("faster-whisper", STT_SPEC_VERSION, ["words"])
        self.config = FasterWhisperConfig.model_validate(dict(cfg or {}))
        self._factory = model_factory or load_whisper_model
        self._models: dict[str, Any] = {}

    def model(self, name: str | None = None) -> Any:
        """The loaded model of a name, or of the config ``model``."""
        chosen = name or self.config.model
        if chosen not in self._models:
            self._models[chosen] = self._factory(chosen, self.config)
        return self._models[chosen]

    def transcribe(
        self,
        audio: MediaInput,
        *,
        language: str | None = None,
        model: str | None = None,
        words: bool = False,
        options: Mapping[str, Any] | None = None,
    ) -> Transcript:
        if words and not self.supports("words"):
            raise capability_missing("stt", self.name, "words")
        data, _ = read_media("stt", audio)
        source: Any = str(audio) if isinstance(audio, str | Path) else io.BytesIO(data)
        raw_segments, info = self.model(model).transcribe(
            source,
            language=language,
            word_timestamps=words,
            beam_size=self.config.beam_size,
            vad_filter=self.config.vad_filter,
            **dict(options or {}),
        )
        segments = tuple(
            Segment(
                id=int(raw.id),
                start=float(raw.start),
                end=float(raw.end),
                text=str(raw.text).strip(),
                words=tuple(_word(w) for w in raw.words or ()) if words else (),
                avg_logprob=float(raw.avg_logprob),
                no_speech_prob=float(raw.no_speech_prob),
            )
            for raw in raw_segments
        )
        return Transcript(
            text=join_text(segments),
            language=str(info.language or language or "und"),
            duration=float(info.duration) if info.duration is not None else None,
            segments=segments,
            words=tuple(w for s in segments for w in s.words) if words else None,
        )

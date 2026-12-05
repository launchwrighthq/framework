"""The ``whisperx`` stt driver: batched Whisper, word alignment and speaker diarization.

It needs the package ``whisperx`` (``pip install whisperx``) and, for speakers, a Hugging Face
token that may read the pyannote models. The package loads on the first call, not at import.
Each model loads once per driver. A test passes ``backend`` with the same functions as the
``whisperx`` module, so no test needs a GPU or a model download.
"""

from __future__ import annotations

import tempfile
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing, output_invalid
from launchwright.ai_media.services.extras import import_extra
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import STT_SPEC_VERSION, Segment, Transcript, Word, join_text, ordered_speakers

#: Gives the ``whisperx`` module, or an object with the same functions.
BackendLoader = Callable[[], Any]


class WhisperXConfig(DriverConfig):
    """Config of the ``whisperx`` driver. ``diarize`` needs ``hfToken``."""

    model: str = Field(default="large-v3", min_length=1)
    device: str = "cuda"
    compute_type: str = "float16"
    batch_size: int = Field(default=16, gt=0)
    download_root: str | None = None
    diarize: bool = False
    hf_token: str | None = Field(default=None, min_length=1, repr=False)
    min_speakers: int | None = Field(default=None, gt=0)
    max_speakers: int | None = Field(default=None, gt=0)


def load_whisperx() -> Any:
    """Import ``whisperx``. Raise ``ai-media.extra.missing`` without it."""
    return import_extra("whisperx", "whisperx", "pip install whisperx")


def _diarization_pipeline(backend: Any) -> Any:
    """``DiarizationPipeline`` moved to ``whisperx.diarize`` in whisperx 3.4."""
    holder = getattr(backend, "diarize", None)
    found = getattr(holder, "DiarizationPipeline", None) or getattr(
        backend, "DiarizationPipeline", None
    )
    if found is None:
        raise output_invalid("stt", "whisperx", "the backend has no DiarizationPipeline")
    return found


class WhisperXDriver(BaseDriver):
    """Speech to text with WhisperX. ``backend`` replaces the import of ``whisperx``."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, backend: BackendLoader | None = None
    ) -> None:
        self.config = WhisperXConfig.model_validate(dict(cfg or {}))
        if self.config.diarize and self.config.hf_token is None:
            raise KeyError("hfToken")
        capabilities = ["words", "speakers"] if self.config.diarize else ["words"]
        super().__init__("whisperx", STT_SPEC_VERSION, capabilities)
        self._load = backend or load_whisperx
        self._backend: Any = None
        self._models: dict[str, Any] = {}
        self._aligners: dict[str, tuple[Any, Any]] = {}
        self._diarizer: Any = None

    def backend(self) -> Any:
        """The ``whisperx`` module, imported once."""
        if self._backend is None:
            self._backend = self._load()
        return self._backend

    def model(self, name: str | None = None, language: str | None = None) -> Any:
        """The loaded ASR model of a name and language."""
        chosen = name or self.config.model
        key = f"{chosen}:{language or ''}"
        if key not in self._models:
            self._models[key] = self.backend().load_model(
                chosen,
                self.config.device,
                compute_type=self.config.compute_type,
                language=language,
                download_root=self.config.download_root,
            )
        return self._models[key]

    def _aligner(self, language: str) -> tuple[Any, Any]:
        if language not in self._aligners:
            self._aligners[language] = self.backend().load_align_model(
                language_code=language, device=self.config.device
            )
        return self._aligners[language]

    def _speakers(self, audio: Any, result: dict[str, Any]) -> dict[str, Any]:
        backend = self.backend()
        if self._diarizer is None:
            pipeline = _diarization_pipeline(backend)
            token = self.config.hf_token
            self._diarizer = pipeline(use_auth_token=token, device=self.config.device)
        limits = {
            k: v
            for k, v in (
                ("min_speakers", self.config.min_speakers),
                ("max_speakers", self.config.max_speakers),
            )
            if v is not None
        }
        turns = self._diarizer(audio, **limits)
        assigned: dict[str, Any] = backend.assign_word_speakers(turns, result)
        return assigned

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
        data, name = read_media("stt", audio)
        backend = self.backend()
        with tempfile.TemporaryDirectory(prefix="lw-whisperx-") as scratch:
            path = Path(audio) if isinstance(audio, str | Path) else Path(scratch) / name
            if not isinstance(audio, str | Path):
                path.write_bytes(data)
            samples = backend.load_audio(str(path))
            result: dict[str, Any] = self.model(model, language).transcribe(
                samples, batch_size=self.config.batch_size, language=language, **dict(options or {})
            )
            detected = str(result.get("language") or language or "und")
            if words or self.config.diarize:
                align_model, metadata = self._aligner(detected)
                result = backend.align(
                    result["segments"],
                    align_model,
                    metadata,
                    samples,
                    self.config.device,
                    return_char_alignments=False,
                )
            if self.config.diarize:
                result = self._speakers(samples, result)
            duration = len(samples) / 16000 if hasattr(samples, "__len__") else None
        full = tuple(_segment(i, raw) for i, raw in enumerate(result.get("segments") or ()))
        if not full:
            raise output_invalid("stt", self.name, "no segments")
        segments = full if words else tuple(_without_words(s) for s in full)
        return Transcript(
            text=join_text(segments),
            language=detected,
            duration=duration,
            segments=segments,
            words=tuple(w for s in segments for w in s.words) if words else None,
            speakers=ordered_speakers(full) if self.config.diarize else None,
        )


def _without_words(segment: Segment) -> Segment:
    return Segment(
        segment.id, segment.start, segment.end, segment.text, segment.speaker, (), None, None
    )


def _segment(index: int, raw: Mapping[str, Any]) -> Segment:
    start, end = float(raw["start"]), float(raw["end"])
    words: list[Word] = []
    cursor = start
    for w in raw.get("words") or ():
        # The aligner gives no times for a token it cannot align, such as a number.
        w_start = float(w["start"]) if w.get("start") is not None else cursor
        w_end = float(w["end"]) if w.get("end") is not None else max(w_start, cursor)
        cursor = w_end
        score = w.get("score")
        words.append(
            Word(
                text=str(w["word"]).strip(),
                start=w_start,
                end=w_end,
                probability=float(score) if score is not None else None,
                speaker=w.get("speaker"),
            )
        )
    return Segment(
        id=index,
        start=start,
        end=end,
        text=str(raw["text"]).strip(),
        speaker=raw.get("speaker"),
        words=tuple(words),
    )

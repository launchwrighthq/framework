"""The ``openai-compatible`` stt driver: ``POST <baseUrl>/audio/transcriptions``.

It asks for ``verbose_json``. OpenAI, Groq, vLLM, LocalAI and self-hosted Whisper servers take
this call. A server that adds a ``speaker`` to each segment and word gives speakers when the
config sets ``speakers = true``.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing, output_invalid
from launchwright.ai_media.services.http import HttpApi, bearer
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import STT_SPEC_VERSION, Segment, Transcript, Word, join_text, ordered_speakers


class OpenAiSttConfig(DriverConfig):
    """Config of the ``openai-compatible`` stt driver. ``baseUrl`` ends with ``/v1``."""

    base_url: str = Field(min_length=1)
    api_key: str | None = Field(default=None, min_length=1)
    model: str = Field(default="whisper-1", min_length=1)
    timeout: float = Field(default=600.0, gt=0)
    words: bool = True
    speakers: bool = False


def _float(raw: Any) -> float | None:
    return float(raw) if isinstance(raw, int | float) else None


def _word(raw: Mapping[str, Any]) -> Word:
    probability = raw.get("probability", raw.get("score"))
    return Word(
        text=str(raw.get("word", "")).strip(),
        start=float(raw.get("start") or 0.0),
        end=float(raw.get("end") or 0.0),
        probability=_float(probability),
        speaker=raw.get("speaker"),
    )


def parse_verbose(body: Mapping[str, Any], *, words: bool, hint: str | None) -> Transcript:
    """The ``Transcript`` of a ``verbose_json`` body."""
    flat = tuple(_word(w) for w in body.get("words") or [])
    segments: list[Segment] = []
    for i, raw in enumerate(body.get("segments") or []):
        start, end = float(raw.get("start") or 0.0), float(raw.get("end") or 0.0)
        own = tuple(_word(w) for w in raw.get("words") or [])
        if words and not own:
            own = tuple(w for w in flat if start <= w.start < end)
        segments.append(
            Segment(
                id=int(raw.get("id", i)),
                start=start,
                end=end,
                text=str(raw.get("text", "")).strip(),
                speaker=raw.get("speaker"),
                words=own if words else (),
                avg_logprob=_float(raw.get("avg_logprob")),
                no_speech_prob=_float(raw.get("no_speech_prob")),
            )
        )
    found = tuple(segments)
    text = str(body.get("text") or join_text(found)).strip()
    speakers = ordered_speakers(found)
    all_words = flat or tuple(w for s in found for w in s.words)
    return Transcript(
        text=text,
        language=str(body.get("language") or hint or "und"),
        duration=_float(body.get("duration")),
        segments=found,
        words=all_words if words else None,
        speakers=speakers or None,
    )


class OpenAiCompatibleSttDriver(BaseDriver):
    """Speech to text over the OpenAI transcription API."""

    def __init__(
        self, cfg: Mapping[str, Any] | None = None, *, client: httpx.Client | None = None
    ) -> None:
        config = OpenAiSttConfig.model_validate(dict(cfg or {}))
        caps = [c for c, on in (("words", config.words), ("speakers", config.speakers)) if on]
        super().__init__("openai-compatible", STT_SPEC_VERSION, caps)
        self.model = config.model
        self.api = HttpApi(
            self.name,
            config.base_url,
            headers=bearer(config.api_key),
            timeout=config.timeout,
            client=client,
        )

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
        form: dict[str, Any] = {"model": model or self.model, "response_format": "verbose_json"}
        if language:
            form["language"] = language
        if words:
            form["timestamp_granularities[]"] = ["segment", "word"]
        form.update({k: str(v) for k, v in (options or {}).items()})
        body = self.api.json(
            "POST", "audio/transcriptions", data=form, files={"file": (name, data)}
        )
        if not isinstance(body, Mapping) or "text" not in body:
            raise output_invalid("stt", self.name, "the body has no 'text'")
        return parse_verbose(body, words=words, hint=language)

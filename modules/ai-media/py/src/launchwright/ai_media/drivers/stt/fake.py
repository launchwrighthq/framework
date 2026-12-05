"""The ``fake`` stt driver: a fixed transcript with words and two speakers."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
from typing import Any

from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver

from .contract import STT_SPEC_VERSION, Segment, Transcript, Word, join_text, ordered_speakers

#: The sentences of the fake transcript. Each one is a segment of two seconds.
SENTENCES = ("Hello from the fake transcriber.", "This is the second segment.")


def _segment(index: int, sentence: str, speaker: str) -> Segment:
    start = index * 2.0
    tokens = sentence.split()
    step = 2.0 / len(tokens)
    words = tuple(
        Word(token, round(start + i * step, 3), round(start + (i + 1) * step, 3), 0.99, speaker)
        for i, token in enumerate(tokens)
    )
    return Segment(index, start, start + 2.0, sentence, speaker, words, -0.1, 0.01)


class FakeSttDriver(BaseDriver):
    """Every call gives the same transcript. ``calls`` records the language and model asked for."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", STT_SPEC_VERSION, ["words", "speakers"])
        self.sentences: tuple[str, ...] = tuple((cfg or {}).get("sentences", SENTENCES))
        self.calls: list[dict[str, Any]] = []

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
        self.calls.append({"language": language, "model": model, "bytes": len(data)})
        speakers = ("SPEAKER_00", "SPEAKER_01")
        full = tuple(
            _segment(i, sentence, speakers[i % 2]) for i, sentence in enumerate(self.sentences)
        )
        segments = full if words else tuple(replace(s, words=()) for s in full)
        return Transcript(
            text=join_text(segments),
            language=language or "en",
            duration=len(segments) * 2.0,
            segments=segments,
            words=tuple(w for s in full for w in s.words) if words else None,
            speakers=ordered_speakers(full),
        )

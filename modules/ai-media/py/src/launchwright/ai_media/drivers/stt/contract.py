"""The ``stt`` driver kind: speech to text with segments, words and speakers."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable

from launchwright.ai_media.services.inputs import MediaInput
from launchwright.kernel import Driver

STT_SPEC_VERSION = "1"

#: ``words``: times per word. ``speakers``: a speaker label per segment and per word.
CAPABILITIES = frozenset({"words", "speakers"})


@dataclass(frozen=True)
class Word:
    """One word. Times are seconds from the start of the audio."""

    text: str
    start: float
    end: float
    probability: float | None = None
    speaker: str | None = None


@dataclass(frozen=True)
class Segment:
    """One segment of speech. ``words`` is empty unless the call asked for words."""

    id: int
    start: float
    end: float
    text: str
    speaker: str | None = None
    words: tuple[Word, ...] = ()
    avg_logprob: float | None = None
    no_speech_prob: float | None = None


@dataclass(frozen=True)
class Transcript:
    """The text of the audio. ``words`` and ``speakers`` are None when the call did not get them."""

    text: str
    language: str
    duration: float | None
    segments: tuple[Segment, ...]
    words: tuple[Word, ...] | None = None
    speakers: tuple[str, ...] | None = None


@runtime_checkable
class SttDriver(Driver, Protocol):
    """Speech to text. ``model`` overrides the model of the driver config for one call."""

    def transcribe(
        self,
        audio: MediaInput,
        *,
        language: str | None = None,
        model: str | None = None,
        words: bool = False,
        options: Mapping[str, Any] | None = None,
    ) -> Transcript:
        """Raise ``ai-media.input.not_found`` or ``ai-media.input.empty`` for a bad input.

        ``words=True`` needs the capability ``words`` (``ai-media.capability.missing``).
        """
        ...


def join_text(segments: tuple[Segment, ...]) -> str:
    """The text of the segments, joined by one space."""
    return " ".join(s.text.strip() for s in segments if s.text.strip())


def ordered_speakers(segments: tuple[Segment, ...]) -> tuple[str, ...]:
    """The speaker labels of the segments and their words, each once, in order of appearance."""
    labels: dict[str, None] = {}
    for segment in segments:
        for label in (segment.speaker, *(w.speaker for w in segment.words)):
            if label is not None:
                labels.setdefault(label)
    return tuple(labels)

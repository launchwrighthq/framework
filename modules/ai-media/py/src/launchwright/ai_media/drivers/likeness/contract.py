"""The ``likeness`` driver kind: how much a candidate looks or sounds like a reference person."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Protocol, runtime_checkable

from launchwright.ai_media.services.inputs import MediaInput
from launchwright.kernel import Driver, LaunchwrightError

LIKENESS_SPEC_VERSION = "1"

#: ``face``: images of a face. ``voice``: recordings of a voice.
CAPABILITIES = frozenset({"face", "voice"})

Modality = Literal["face", "voice"]

#: One embedding: a vector of floats. A driver gives one per face or voice that it finds.
Embedding = Sequence[float]


@dataclass(frozen=True)
class Likeness:
    """The result of a comparison.

    ``score`` is from 0 (no likeness) to 1 (the same person). ``match`` is ``score >= threshold``.
    The counts are the faces or voices that the driver found in each input. The score is the best
    pair of a reference subject and a candidate subject.
    """

    modality: Modality
    score: float
    threshold: float
    match: bool
    reference_count: int
    candidate_count: int


@runtime_checkable
class LikenessDriver(Driver, Protocol):
    """Compares a candidate with a reference. ``threshold`` overrides the driver threshold."""

    def compare(
        self,
        reference: MediaInput,
        candidate: MediaInput,
        *,
        modality: Modality = "face",
        threshold: float | None = None,
        model: str | None = None,
    ) -> Likeness:
        """Raise ``ai-media.likeness.no_subject`` when an input holds no face or voice,
        ``ai-media.capability.missing`` for a modality that the driver does not compare, and
        ``ai-media.params.invalid`` for a threshold outside 0 to 1."""
        ...


def no_subject(driver: str, modality: Modality, which: str) -> LaunchwrightError:
    """The error ``ai-media.likeness.no_subject``."""
    return LaunchwrightError(
        "ai-media.likeness.no_subject",
        f"likeness driver '{driver}' found no {modality} in the {which}",
        context={"driver": driver, "modality": modality, "input": which},
    )


def check_threshold(threshold: float) -> float:
    """The threshold, or ``ai-media.params.invalid`` when it is outside 0 to 1."""
    if not 0.0 <= threshold <= 1.0:
        raise LaunchwrightError(
            "ai-media.params.invalid",
            f"likeness threshold {threshold} is outside 0 to 1",
            context={"param": "threshold", "value": threshold},
        )
    return threshold


def cosine(a: Embedding, b: Embedding) -> float:
    """The cosine similarity of two vectors of the same length. 0 for a zero vector."""
    if len(a) != len(b):
        raise LaunchwrightError(
            "ai-media.output.invalid",
            f"likeness embeddings differ in length: {len(a)} and {len(b)}",
            context={"lengths": [len(a), len(b)]},
        )
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return dot / norm if norm else 0.0


def likeness_of(
    driver: str,
    modality: Modality,
    references: Sequence[Embedding],
    candidates: Sequence[Embedding],
    threshold: float,
) -> Likeness:
    """The likeness of the best pair. A negative cosine counts as 0."""
    if not references:
        raise no_subject(driver, modality, "reference")
    if not candidates:
        raise no_subject(driver, modality, "candidate")
    best = max(cosine(r, c) for r in references for c in candidates)
    score = round(min(1.0, max(0.0, best)), 6)
    return Likeness(
        modality=modality,
        score=score,
        threshold=threshold,
        match=score >= threshold,
        reference_count=len(references),
        candidate_count=len(candidates),
    )

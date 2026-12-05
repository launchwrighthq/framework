"""The ``fake`` likeness driver: one embedding per input, taken from a hash of its bytes."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from typing import Any

from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver

from .contract import (
    LIKENESS_SPEC_VERSION,
    Embedding,
    Likeness,
    Modality,
    check_threshold,
    likeness_of,
)

#: An image with no face: a black PNG. The fake finds no subject in it, and no real face model does.
BLANK = solid_png(64, 64, (0, 0, 0))


def hash_embedding(data: bytes, size: int = 16) -> list[float]:
    """A vector of ``size`` values from -1 to 1. The same bytes give the same vector, and other
    bytes give a vector with a low cosine to it."""
    digest = hashlib.sha256(data).digest()
    return [digest[i % len(digest)] / 127.5 - 1.0 for i in range(size)]


class FakeLikenessDriver(BaseDriver):
    """The same bytes match, other bytes do not, and ``BLANK`` holds no subject. Config
    ``threshold`` (default 0.8). ``calls`` records each comparison."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", LIKENESS_SPEC_VERSION, ["face", "voice"])
        self.threshold = check_threshold(float((cfg or {}).get("threshold", 0.8)))
        self.calls: list[dict[str, Any]] = []

    def _embed(self, data: bytes) -> list[Embedding]:
        return [] if data == BLANK else [hash_embedding(data)]

    def compare(
        self,
        reference: MediaInput,
        candidate: MediaInput,
        *,
        modality: Modality = "face",
        threshold: float | None = None,
        model: str | None = None,
    ) -> Likeness:
        limit = check_threshold(self.threshold if threshold is None else threshold)
        ref, _ = read_media("likeness", reference)
        cand, _ = read_media("likeness", candidate)
        self.calls.append({"modality": modality, "model": model, "threshold": limit})
        return likeness_of(self.name, modality, self._embed(ref), self._embed(cand), limit)

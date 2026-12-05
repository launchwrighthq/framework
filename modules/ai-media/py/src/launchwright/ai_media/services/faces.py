"""The shared part of the face likeness drivers: one face embedder per model, loaded once.

A driver gives a loader ``(model, config) -> Embedder``. A test passes its own loader, so no
test needs a GPU or a model download.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from launchwright.ai_media.drivers.likeness.contract import (
    LIKENESS_SPEC_VERSION,
    Embedding,
    Likeness,
    Modality,
    check_threshold,
    likeness_of,
)
from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import BaseDriver, LaunchwrightError
from pydantic import Field

#: Image bytes to one embedding per face found.
Embedder = Callable[[bytes], Sequence[Embedding]]


@dataclass(frozen=True)
class DetectedFace:
    """One face of an image.

    ``box`` is ``(x1, y1, x2, y2)`` in pixels of the image, with the origin at the top left.
    ``age`` is in years, or None when the model pack has no age model.
    """

    embedding: Embedding
    box: tuple[float, float, float, float]
    age: int | None = None


class FaceConfig(DriverConfig):
    """The keys of every face likeness driver. ``model`` names the model of the driver."""

    model: str = Field(min_length=1)
    root: str | None = None
    providers: tuple[str, ...] = ("CUDAExecutionProvider", "CPUExecutionProvider")
    ctx_id: int = 0
    det_size: int = Field(default=640, gt=0)
    threshold: float = Field(default=0.45, ge=0.0, le=1.0)


def decode_image(cv2: Any, numpy: Any, data: bytes) -> Any:
    """The BGR pixel array of image bytes. Raise ``ai-media.input.invalid``."""
    image = cv2.imdecode(numpy.frombuffer(data, numpy.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise LaunchwrightError(
            "ai-media.input.invalid",
            "likeness input is not an image that OpenCV can read",
            context={"kind": "likeness", "bytes": len(data)},
        )
    return image


class FaceEmbeddingDriver[C: FaceConfig](BaseDriver):
    """Face likeness from embeddings. ``compare(model=...)`` replaces the config ``model``."""

    def __init__(self, name: str, config: C, loader: Callable[[str, C], Embedder]) -> None:
        super().__init__(name, LIKENESS_SPEC_VERSION, ["face"])
        self.config = config
        self._factory = loader
        self._embedders: dict[str, Embedder] = {}

    def embedder(self, name: str | None = None) -> Embedder:
        """The loaded model of a name, or of the config ``model``."""
        chosen = name or self.config.model
        if chosen not in self._embedders:
            self._embedders[chosen] = self._factory(chosen, self.config)
        return self._embedders[chosen]

    def compare(
        self,
        reference: MediaInput,
        candidate: MediaInput,
        *,
        modality: Modality = "face",
        threshold: float | None = None,
        model: str | None = None,
    ) -> Likeness:
        if not self.supports(modality):
            raise capability_missing("likeness", self.name, modality)
        limit = check_threshold(self.config.threshold if threshold is None else threshold)
        ref, _ = read_media("likeness", reference)
        cand, _ = read_media("likeness", candidate)
        embed = self.embedder(model)
        return likeness_of(self.name, modality, embed(ref), embed(cand), limit)

"""The ``insightface`` likeness driver: face embeddings of an InsightFace model pack.

It needs the packages ``insightface``, ``onnxruntime`` (or ``onnxruntime-gpu``) and
``opencv-python-headless``. They load on the first call, not at import. Each model pack loads
once per driver. A test passes ``embedder_factory``, so no test needs a GPU or a model download.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from launchwright.ai_media.services.extras import import_extra
from launchwright.ai_media.services.faces import (
    Embedder,
    FaceConfig,
    FaceEmbeddingDriver,
    decode_image,
)
from pydantic import Field

#: ``(model pack name, config) -> Embedder``.
EmbedderFactory = Callable[[str, "InsightFaceConfig"], Embedder]

INSTALL = "pip install insightface onnxruntime opencv-python-headless"


class InsightFaceConfig(FaceConfig):
    """Config of the ``insightface`` driver."""

    model: str = Field(default="buffalo_l", min_length=1)
    #: The cosine of two faces of one person is about 0.4 and more with ``buffalo_l``.
    threshold: float = Field(default=0.45, ge=0.0, le=1.0)


def load_insightface(name: str, config: InsightFaceConfig) -> Embedder:
    """Prepare a ``FaceAnalysis`` model pack. Raise ``ai-media.extra.missing`` without it."""
    face_app = import_extra("insightface", "insightface.app", INSTALL)
    cv2 = import_extra("insightface", "cv2", INSTALL)
    numpy = import_extra("insightface", "numpy", INSTALL)
    options = {"root": config.root} if config.root else {}
    analysis = face_app.FaceAnalysis(name=name, providers=list(config.providers), **options)
    analysis.prepare(ctx_id=config.ctx_id, det_size=(config.det_size, config.det_size))

    def embed(data: bytes) -> list[list[float]]:
        image = decode_image(cv2, numpy, data)
        return [[float(v) for v in face.normed_embedding] for face in analysis.get(image)]

    return embed


class InsightFaceLikenessDriver(FaceEmbeddingDriver[InsightFaceConfig]):
    """Face likeness with InsightFace. ``embedder_factory`` replaces the model loader."""

    def __init__(
        self,
        cfg: Mapping[str, Any] | None = None,
        *,
        embedder_factory: EmbedderFactory | None = None,
    ) -> None:
        config = InsightFaceConfig.model_validate(dict(cfg or {}))
        super().__init__("insightface", config, embedder_factory or load_insightface)

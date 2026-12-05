"""The ``adaface`` likeness driver: AdaFace face embeddings from an ONNX file.

An InsightFace detector pack finds each face and its five landmarks. Each face is aligned to a
112x112 crop. The ONNX model takes the crop as BGR pixels scaled to -1..1, in NCHW order, as
the AdaFace export does. It needs the packages ``insightface``, ``onnxruntime`` and
``opencv-python-headless``. They load on the first call, not at import.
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

#: ``(ONNX file path, config) -> Embedder``.
EmbedderFactory = Callable[[str, "AdaFaceConfig"], Embedder]

INSTALL = "pip install insightface onnxruntime opencv-python-headless"
#: The side of the aligned crop that AdaFace takes, in pixels.
CROP = 112


class AdaFaceConfig(FaceConfig):
    """Config of the ``adaface`` driver. ``model`` is the path of the ONNX file."""

    detector: str = Field(default="buffalo_l", min_length=1)
    #: A first value. Tune it on your own face pairs.
    threshold: float = Field(default=0.4, ge=0.0, le=1.0)


def to_tensor(numpy: Any, crop: Any) -> Any:
    """A batch of one crop: BGR pixels scaled to -1..1, NCHW."""
    return ((crop.astype(numpy.float32) / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[None]


def load_adaface(path: str, config: AdaFaceConfig) -> Embedder:
    """Prepare the detector and the ONNX session. Raise ``ai-media.extra.missing`` without them."""
    face_app = import_extra("adaface", "insightface.app", INSTALL)
    align = import_extra("adaface", "insightface.utils.face_align", INSTALL)
    onnxruntime = import_extra("adaface", "onnxruntime", INSTALL)
    cv2 = import_extra("adaface", "cv2", INSTALL)
    numpy = import_extra("adaface", "numpy", INSTALL)
    options = {"root": config.root} if config.root else {}
    detector = face_app.FaceAnalysis(
        name=config.detector,
        allowed_modules=["detection"],
        providers=list(config.providers),
        **options,
    )
    detector.prepare(ctx_id=config.ctx_id, det_size=(config.det_size, config.det_size))
    session = onnxruntime.InferenceSession(path, providers=list(config.providers))
    input_name = session.get_inputs()[0].name

    def embed(data: bytes) -> list[list[float]]:
        image = decode_image(cv2, numpy, data)
        vectors: list[list[float]] = []
        for face in detector.get(image):
            crop = align.norm_crop(image, landmark=face.kps, image_size=CROP)
            output = session.run(None, {input_name: to_tensor(numpy, crop)})[0]
            vectors.append([float(v) for v in output[0]])
        return vectors

    return embed


class AdaFaceLikenessDriver(FaceEmbeddingDriver[AdaFaceConfig]):
    """Face likeness with AdaFace. ``embedder_factory`` replaces the model loader."""

    def __init__(
        self,
        cfg: Mapping[str, Any] | None = None,
        *,
        embedder_factory: EmbedderFactory | None = None,
    ) -> None:
        config = AdaFaceConfig.model_validate(dict(cfg or {}))
        super().__init__("adaface", config, embedder_factory or load_adaface)

"""The ``insightface`` likeness driver: face embeddings of an InsightFace model pack.

It needs the packages ``insightface``, ``onnxruntime`` (or ``onnxruntime-gpu``) and
``opencv-python-headless``. They load on the first call, not at import. Each model pack loads
once per driver. A test passes ``embedder_factory``, so no test needs a GPU or a model download.
"""

from __future__ import annotations

import os
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from launchwright.ai_media.services.errors import capability_missing
from launchwright.ai_media.services.extras import import_extra
from launchwright.ai_media.services.faces import (
    DetectedFace,
    Embedder,
    FaceConfig,
    FaceEmbeddingDriver,
    decode_image,
)
from launchwright.ai_media.services.inputs import MediaInput, read_media
from launchwright.kernel import LaunchwrightError
from pydantic import Field

#: ``(model pack name or folder, config) -> Embedder``.
EmbedderFactory = Callable[[str, "InsightFaceConfig"], Embedder]

INSTALL = "pip install insightface onnxruntime opencv-python-headless"


@runtime_checkable
class FaceReader(Protocol):
    """An embedder that also gives the box and the age of each face."""

    def faces(self, data: bytes) -> Sequence[DetectedFace]: ...


class InsightFaceConfig(FaceConfig):
    """Config of the ``insightface`` driver.

    ``model`` is a pack name, such as ``buffalo_l``, or the folder that holds the ONNX files of
    a pack. A value with a path separator is a folder. A pack name loads from
    ``<root>/models/<name>``, and InsightFace downloads a pack that is not there.
    """

    model: str = Field(default="buffalo_l", min_length=1)
    #: The cosine of two faces of one person is about 0.4 and more with ``buffalo_l``.
    threshold: float = Field(default=0.45, ge=0.0, le=1.0)


def is_folder(model: str) -> bool:
    """True when ``model`` is a folder path and not a pack name."""
    return os.sep in model or "/" in model


def pack_folder(model: str) -> str:
    """The absolute path of a pack folder. InsightFace takes it in place of a pack name, and
    an absolute path keeps it from a lookup under ``root`` and from a download.

    Raise ``ai-media.input.not_found`` for a missing folder and ``ai-media.input.invalid`` for
    a folder with no ONNX file.
    """
    folder = Path(model).expanduser().resolve()
    if not folder.is_dir():
        raise LaunchwrightError(
            "ai-media.input.not_found",
            f"No model pack folder '{folder}'",
            context={"kind": "likeness", "path": str(folder)},
        )
    if not any(folder.glob("*.onnx")):
        raise LaunchwrightError(
            "ai-media.input.invalid",
            f"The model pack folder '{folder}' holds no ONNX file",
            context={"kind": "likeness", "path": str(folder)},
        )
    return str(folder)


class InsightFacePack:
    """A prepared ``FaceAnalysis`` pack. A call gives the embeddings, ``faces`` gives each face
    with its box and age."""

    def __init__(self, analysis: Any, cv2: Any, numpy: Any) -> None:
        self._analysis = analysis
        self._cv2 = cv2
        self._numpy = numpy

    def faces(self, data: bytes) -> list[DetectedFace]:
        image = decode_image(self._cv2, self._numpy, data)
        found: list[DetectedFace] = []
        for face in self._analysis.get(image):
            x1, y1, x2, y2 = (float(v) for v in face.bbox)
            age = None if face.age is None else int(face.age)
            vector = [float(v) for v in face.normed_embedding]
            found.append(DetectedFace(embedding=vector, box=(x1, y1, x2, y2), age=age))
        return found

    def __call__(self, data: bytes) -> list[Sequence[float]]:
        return [face.embedding for face in self.faces(data)]


def load_insightface(name: str, config: InsightFaceConfig) -> InsightFacePack:
    """Prepare a ``FaceAnalysis`` model pack. Raise ``ai-media.extra.missing`` without it."""
    face_app = import_extra("insightface", "insightface.app", INSTALL)
    cv2 = import_extra("insightface", "cv2", INSTALL)
    numpy = import_extra("insightface", "numpy", INSTALL)
    options = {"root": config.root} if config.root else {}
    pack = pack_folder(name) if is_folder(name) else name
    analysis = face_app.FaceAnalysis(name=pack, providers=list(config.providers), **options)
    analysis.prepare(ctx_id=config.ctx_id, det_size=(config.det_size, config.det_size))
    return InsightFacePack(analysis, cv2, numpy)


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

    def faces(self, image: MediaInput, *, model: str | None = None) -> list[DetectedFace]:
        """Each face of an image with its embedding, box and age, in the order of the detector.

        Raise ``ai-media.capability.missing`` when ``embedder_factory`` gave an embedder that
        has no ``faces``.
        """
        data, _ = read_media("likeness", image)
        pack = self.embedder(model)
        if not isinstance(pack, FaceReader):
            raise capability_missing("likeness", self.name, "faces")
        return list(pack.faces(data))

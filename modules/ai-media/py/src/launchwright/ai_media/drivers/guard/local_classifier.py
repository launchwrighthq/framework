"""The ``local-classifier`` guard driver: an image classifier in this process.

It runs a Hugging Face ``image-classification`` pipeline, by default
``Falconsai/nsfw_image_detection`` with the labels ``normal`` and ``nsfw``. ``blocked`` maps a
label to the score from which the label blocks an image. The driver checks images only. It
needs the packages ``transformers``, ``torch`` and ``pillow``. They load on the first call.
"""

from __future__ import annotations

import io
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing, output_invalid
from launchwright.ai_media.services.extras import import_extra
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import GUARD_SPEC_VERSION, Verdict, require_image

#: Image bytes to ``(label, score)`` pairs, one per label of the model.
Classifier = Callable[[bytes], Sequence[tuple[str, float]]]
#: ``(model id, config) -> Classifier``.
ClassifierFactory = Callable[[str, "LocalClassifierConfig"], Classifier]

INSTALL = "pip install transformers torch pillow"


class LocalClassifierConfig(DriverConfig):
    """Config of the ``local-classifier`` guard driver. ``model`` is a Hub id or a folder."""

    model: str = Field(default="Falconsai/nsfw_image_detection", min_length=1)
    device: str | None = Field(default=None, min_length=1)
    blocked: dict[str, float] = Field(default_factory=lambda: {"nsfw": 0.5}, min_length=1)


def load_classifier(model: str, config: LocalClassifierConfig) -> Classifier:
    """Load an ``image-classification`` pipeline. Raise ``ai-media.extra.missing`` without it."""
    transformers = import_extra("local-classifier", "transformers", INSTALL)
    pil_image = import_extra("local-classifier", "PIL.Image", INSTALL)
    options = {"device": config.device} if config.device else {}
    pipe = transformers.pipeline("image-classification", model=model, **options)

    def classify(data: bytes) -> list[tuple[str, float]]:
        picture = pil_image.open(io.BytesIO(data)).convert("RGB")
        return [(str(r["label"]), float(r["score"])) for r in pipe(picture, top_k=None)]

    return classify


class LocalClassifierGuardDriver(BaseDriver):
    """Image checks with a local classifier. ``classifier_factory`` replaces the loader."""

    def __init__(
        self,
        cfg: Mapping[str, Any] | None = None,
        *,
        classifier_factory: ClassifierFactory | None = None,
    ) -> None:
        super().__init__("local-classifier", GUARD_SPEC_VERSION, ["image"])
        self.config = LocalClassifierConfig.model_validate(dict(cfg or {}))
        self._factory = classifier_factory or load_classifier
        self._classifiers: dict[str, Classifier] = {}

    def classifier(self, model: str | None = None) -> Classifier:
        """The loaded classifier of a model, or of the config ``model``."""
        chosen = model or self.config.model
        if chosen not in self._classifiers:
            self._classifiers[chosen] = self._factory(chosen, self.config)
        return self._classifiers[chosen]

    def check(self, content: str | bytes, *, model: str | None = None) -> Verdict:
        if not isinstance(content, bytes):
            raise capability_missing("guard", self.name, "text")
        require_image(content)
        scores = dict(self.classifier(model)(content))
        if not scores:
            raise output_invalid("guard", self.name, "the classifier gave no label")
        hits = tuple(
            label for label, limit in self.config.blocked.items() if scores.get(label, 0.0) >= limit
        )
        reason = f"flagged: {', '.join(hits)}" if hits else None
        return Verdict(allowed=not hits, categories=hits, scores=scores, reason=reason)

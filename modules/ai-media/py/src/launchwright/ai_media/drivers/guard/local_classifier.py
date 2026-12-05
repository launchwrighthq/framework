"""The ``local-classifier`` guard driver: an image classifier in this process.

``loader`` picks the model code. ``pipeline`` runs a Hugging Face ``image-classification``
pipeline, by default ``Falconsai/nsfw_image_detection`` with the labels ``normal`` and ``nsfw``.
``shieldgemma2`` and ``llamaguard`` run those guard models. Every loader gives labels with
scores, and ``blocked`` maps a label to the score from which the label blocks an image. The
driver checks images only. It needs the packages ``transformers``, ``torch`` and ``pillow``.
They load on the first call.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any, Literal

from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import capability_missing, output_invalid
from launchwright.ai_media.services.guard_models import LOADERS, Classifier
from launchwright.kernel import BaseDriver
from pydantic import Field, model_validator

from .contract import GUARD_SPEC_VERSION, Verdict, require_image

#: ``(model id, config) -> Classifier``.
ClassifierFactory = Callable[[str, "LocalClassifierConfig"], Classifier]

#: The ``model`` and the ``blocked`` labels of a loader when the config names none.
LOADER_DEFAULTS: dict[str, tuple[str, dict[str, float]]] = {
    "pipeline": ("Falconsai/nsfw_image_detection", {"nsfw": 0.5}),
    "shieldgemma2": (
        "google/shieldgemma-2-4b-it",
        {"dangerous": 0.5, "sexual": 0.5, "violence": 0.5},
    ),
    "llamaguard": ("meta-llama/Llama-Guard-4-12B", {"unsafe": 0.5}),
}


class LocalClassifierConfig(DriverConfig):
    """Config of the ``local-classifier`` guard driver. ``model`` is a Hub id or a folder.

    Without ``model`` or ``blocked``, each takes the value of the loader, so a guard model
    blocks on its own labels and never on the labels of another loader.
    """

    loader: Literal["pipeline", "shieldgemma2", "llamaguard"] = "pipeline"
    model: str = Field(default=LOADER_DEFAULTS["pipeline"][0], min_length=1)
    device: str | None = Field(default=None, min_length=1)
    blocked: dict[str, float] = Field(
        default_factory=lambda: dict(LOADER_DEFAULTS["pipeline"][1]), min_length=1
    )

    @model_validator(mode="before")
    @classmethod
    def _loader_defaults(cls, value: Any) -> Any:
        if not isinstance(value, Mapping) or value.get("loader") not in LOADER_DEFAULTS:
            return value
        model, blocked = LOADER_DEFAULTS[value["loader"]]
        return {"model": model, "blocked": dict(blocked), **value}


def load_classifier(model: str, config: LocalClassifierConfig) -> Classifier:
    """Load the model with the loader of the config. Raise ``ai-media.extra.missing`` without
    the packages."""
    return LOADERS[config.loader](model, config.device)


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

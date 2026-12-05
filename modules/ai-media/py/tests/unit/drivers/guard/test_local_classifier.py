import io
import sys
import types
from typing import Any

import pytest
from launchwright.ai_media import LocalClassifierGuardDriver
from launchwright.ai_media.drivers.guard.local_classifier import (
    LocalClassifierConfig,
    load_classifier,
)
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.testing import raises

PICTURE = solid_png(8, 8, (10, 20, 30))
#: The image that the stand-in classifier scores as nsfw.
FLAGGED = solid_png(8, 8, (250, 0, 0))


def scores(data: bytes) -> list[tuple[str, float]]:
    if data == FLAGGED:
        return [("normal", 0.08), ("nsfw", 0.92)]
    return [("normal", 0.9), ("nsfw", 0.1)]


def module(name: str, **attrs: Any) -> types.ModuleType:
    made = types.ModuleType(name)
    for key, value in attrs.items():
        setattr(made, key, value)
    return made


def make(**cfg: Any) -> LocalClassifierGuardDriver:
    return LocalClassifierGuardDriver(cfg, classifier_factory=lambda model, config: scores)


def test_blocks_an_image_whose_label_reaches_its_score() -> None:
    verdict = make().check(FLAGGED)
    assert (verdict.allowed, verdict.categories) == (False, ("nsfw",))
    assert verdict.scores == {"normal": 0.08, "nsfw": 0.92}
    assert verdict.reason == "flagged: nsfw"
    assert make().check(PICTURE).allowed


def test_takes_its_own_blocked_labels_and_scores() -> None:
    strict = make(blocked={"nsfw": 0.05})
    assert strict.check(PICTURE).categories == ("nsfw",)
    assert make(blocked={"violence": 0.5}).check(FLAGGED).allowed


def test_refuses_a_text_and_bytes_that_are_no_image() -> None:
    raises("ai-media.capability.missing", lambda: make().check("a text"))
    raises("ai-media.input.invalid", lambda: make().check(b"plain bytes"))


def test_refuses_a_classifier_that_gives_no_label() -> None:
    driver = LocalClassifierGuardDriver(classifier_factory=lambda model, config: lambda data: [])
    raises("ai-media.output.invalid", lambda: driver.check(PICTURE))


def test_loads_each_model_once() -> None:
    loaded: list[str] = []

    def factory(model: str, config: LocalClassifierConfig) -> Any:
        loaded.append(model)
        return scores

    driver = LocalClassifierGuardDriver(classifier_factory=factory)
    driver.check(PICTURE)
    driver.check(PICTURE, model="org/other-classifier")
    driver.check(PICTURE)
    assert loaded == ["Falconsai/nsfw_image_detection", "org/other-classifier"]


def test_the_loader_runs_an_image_classification_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, Any]] = []

    class Picture:
        def __init__(self, data: bytes) -> None:
            self.data = data

        def convert(self, mode: str) -> tuple[str, bytes]:
            return mode, self.data

    def pipeline(task: str, **kwargs: Any) -> Any:
        calls.append((task, kwargs))
        result = [{"label": "nsfw", "score": 0.25}, {"label": "normal", "score": 0.75}]
        return lambda picture, top_k: result

    def open_image(buffer: io.BytesIO) -> Picture:
        return Picture(buffer.read())

    monkeypatch.setitem(sys.modules, "transformers", module("transformers", pipeline=pipeline))
    monkeypatch.setitem(sys.modules, "PIL", module("PIL"))
    monkeypatch.setitem(sys.modules, "PIL.Image", module("PIL.Image", open=open_image))
    classify = load_classifier("org/model", LocalClassifierConfig(device="cuda:0"))
    assert classify(PICTURE) == [("nsfw", 0.25), ("normal", 0.75)]
    assert calls == [("image-classification", {"model": "org/model", "device": "cuda:0"})]


def test_without_transformers_the_first_call_names_the_packages(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A None entry in sys.modules makes the import fail, as when the package is not installed.
    monkeypatch.setitem(sys.modules, "transformers", None)
    error = raises("ai-media.extra.missing", lambda: load_classifier("x", LocalClassifierConfig()))
    assert "pip install transformers torch pillow" in str(error)


def test_a_guard_loader_brings_its_own_model_and_blocked_labels() -> None:
    assert LocalClassifierConfig().loader == "pipeline"
    gemma = LocalClassifierConfig.model_validate({"loader": "shieldgemma2"})
    assert gemma.model == "google/shieldgemma-2-4b-it"
    assert gemma.blocked == {"dangerous": 0.5, "sexual": 0.5, "violence": 0.5}
    llama = LocalClassifierConfig.model_validate({"loader": "llamaguard"})
    assert (llama.model, llama.blocked) == ("meta-llama/Llama-Guard-4-12B", {"unsafe": 0.5})


def test_the_config_keys_replace_the_values_of_the_loader() -> None:
    config = LocalClassifierConfig.model_validate(
        {"loader": "llamaguard", "model": "/weights/llama-guard", "blocked": {"S1": 0.5}}
    )
    assert (config.model, config.blocked) == ("/weights/llama-guard", {"S1": 0.5})


def test_the_config_refuses_a_loader_that_the_driver_does_not_have() -> None:
    with pytest.raises(ValueError, match="loader"):
        LocalClassifierConfig.model_validate({"loader": "clip"})

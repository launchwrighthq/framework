import contextlib
import io
import sys
import types
from typing import Any

import pytest
from launchwright.ai_media import LocalClassifierGuardDriver, Verdict
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.services.guard_models import (
    LOADERS,
    llamaguard_scores,
    load_llamaguard,
    load_shieldgemma2,
)
from launchwright.ai_media.testing import raises

PICTURE = solid_png(8, 8, (10, 20, 30))
#: The ``[Yes, No]`` probabilities of the policies dangerous, sexual and violence.
PROBABILITIES = [[0.9, 0.1], [0.2, 0.8], [0.6, 0.4]]
PROMPT_TOKENS = [11, 12, 13]
ANSWER_TOKENS = [21, 22]
ANSWER = "\n\nunsafe\nS1,S12"


class Inputs(dict[str, Any]):
    """Stands in for the batch of a processor: a mapping that moves to a device."""

    def to(self, device: str) -> "Inputs":
        self["moved_to"] = device
        return self


class Net:
    """Stands in for a loaded guard model of either family."""

    def __init__(self, calls: list[Any]) -> None:
        self.calls = calls
        self.device = "cpu"

    def to(self, device: str) -> "Net":
        self.device = device
        return self

    def eval(self) -> "Net":
        return self

    def __call__(self, **inputs: Any) -> Any:
        self.calls.append(("forward", dict(inputs)))
        return types.SimpleNamespace(probabilities=PROBABILITIES)

    def generate(self, **inputs: Any) -> list[list[int]]:
        self.calls.append(("generate", dict(inputs)))
        return [[*PROMPT_TOKENS, *ANSWER_TOKENS]]


class Processor:
    def __init__(self, calls: list[Any]) -> None:
        self.calls = calls

    def __call__(self, **kwargs: Any) -> Inputs:
        self.calls.append(("inputs", kwargs))
        return Inputs(pixel_values="pixels")

    def apply_chat_template(self, messages: list[dict[str, Any]], **kwargs: Any) -> Inputs:
        self.calls.append(("template", messages))
        return Inputs(input_ids=[PROMPT_TOKENS])

    def decode(self, tokens: list[int], *, skip_special_tokens: bool) -> str:
        return ANSWER if tokens == ANSWER_TOKENS else "the prompt"


def fake_modules(monkeypatch: pytest.MonkeyPatch, calls: list[Any]) -> None:
    """Put stand-ins of transformers, torch and PIL in ``sys.modules``."""

    def from_pretrained(kind: str) -> Any:
        def load(model: str, **kwargs: Any) -> Any:
            calls.append((kind, model, kwargs))
            return Processor(calls) if kind == "processor" else Net(calls)

        return types.SimpleNamespace(from_pretrained=load)

    def open_image(buffer: io.BytesIO) -> Any:
        return types.SimpleNamespace(convert=lambda mode: f"{mode} picture")

    modules = {
        "transformers": {
            "AutoProcessor": from_pretrained("processor"),
            "ShieldGemma2ForImageClassification": from_pretrained("shieldgemma2"),
            "AutoModelForImageTextToText": from_pretrained("llamaguard"),
        },
        "torch": {"inference_mode": contextlib.nullcontext},
        "PIL": {},
        "PIL.Image": {"open": open_image},
    }
    for name, attrs in modules.items():
        module = types.ModuleType(name)
        for key, value in attrs.items():
            setattr(module, key, value)
        monkeypatch.setitem(sys.modules, name, module)


def test_shieldgemma2_gives_the_yes_probability_of_each_policy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[Any] = []
    fake_modules(monkeypatch, calls)
    classify = load_shieldgemma2("google/shieldgemma-2-4b-it", "cuda:0")
    assert classify(PICTURE) == [("dangerous", 0.9), ("sexual", 0.2), ("violence", 0.6)]
    assert ("shieldgemma2", "google/shieldgemma-2-4b-it", {"torch_dtype": "auto"}) in calls
    asked = next(c[1] for c in calls if c[0] == "inputs")
    assert asked == {
        "images": ["RGB picture"],
        "policies": ["dangerous", "sexual", "violence"],
        "return_tensors": "pt",
    }
    forward = next(c[1] for c in calls if c[0] == "forward")
    assert forward == {"pixel_values": "pixels", "moved_to": "cuda:0"}


def test_llamaguard_reads_the_answer_after_the_prompt_tokens(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[Any] = []
    fake_modules(monkeypatch, calls)
    classify = load_llamaguard("meta-llama/Llama-Guard-4-12B", None)
    assert classify(PICTURE) == [("unsafe", 1.0), ("S1", 1.0), ("S12", 1.0)]
    messages = next(c[1] for c in calls if c[0] == "template")
    assert messages == [{"role": "user", "content": [{"type": "image", "image": "RGB picture"}]}]
    generated = next(c[1] for c in calls if c[0] == "generate")
    assert generated["input_ids"] == [PROMPT_TOKENS]
    assert (generated["max_new_tokens"], generated["do_sample"]) == (20, False)


def test_llamaguard_scores_a_safe_answer_as_zero_and_refuses_another_text() -> None:
    assert llamaguard_scores(" safe \n") == [("unsafe", 0.0)]
    assert llamaguard_scores("unsafe") == [("unsafe", 1.0)]
    raises("ai-media.output.invalid", lambda: llamaguard_scores("I cannot help with that"))
    raises("ai-media.output.invalid", lambda: llamaguard_scores(""))


def test_each_guard_loader_gives_the_common_verdict(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_modules(monkeypatch, [])
    gemma = LocalClassifierGuardDriver({"loader": "shieldgemma2"}).check(PICTURE)
    assert gemma == Verdict(
        allowed=False,
        categories=("dangerous", "violence"),
        scores={"dangerous": 0.9, "sexual": 0.2, "violence": 0.6},
        reason="flagged: dangerous, violence",
    )
    llama = LocalClassifierGuardDriver({"loader": "llamaguard"}).check(PICTURE)
    assert llama == Verdict(
        allowed=False,
        categories=("unsafe",),
        scores={"unsafe": 1.0, "S1": 1.0, "S12": 1.0},
        reason="flagged: unsafe",
    )


def test_without_torch_a_guard_loader_names_the_packages(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_modules(monkeypatch, [])
    # A None entry in sys.modules makes the import fail, as when the package is not installed.
    monkeypatch.setitem(sys.modules, "torch", None)
    for name in ("shieldgemma2", "llamaguard"):
        error = raises("ai-media.extra.missing", lambda name=name: LOADERS[name]("x", None))
        assert "pip install transformers torch pillow" in str(error)

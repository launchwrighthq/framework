"""The model loaders of the ``local-classifier`` guard driver.

Each loader gives a classifier: image bytes to ``(label, score)`` pairs. ``pipeline`` gives the
labels of an ``image-classification`` model. ``shieldgemma2`` gives one label per policy with the
probability of a violation. ``llamaguard`` gives ``unsafe`` and each hazard category that the
model names, with the score 1.0, because the model answers in text. The packages
``transformers``, ``torch`` and ``pillow`` load on the first call.
"""

from __future__ import annotations

import io
from collections.abc import Callable, Sequence
from typing import Any

from .errors import output_invalid
from .extras import import_extra

#: Image bytes to ``(label, score)`` pairs, one per label of the model.
Classifier = Callable[[bytes], Sequence[tuple[str, float]]]
#: ``(model id or folder, device or None) -> Classifier``.
Loader = Callable[[str, str | None], Classifier]

DRIVER = "local-classifier"
INSTALL = "pip install transformers torch pillow"

#: The policies that ShieldGemma 2 was trained on, in the order of its answer.
SHIELDGEMMA_POLICIES = ("dangerous", "sexual", "violence")
#: A Llama Guard answer is ``safe``, or ``unsafe`` and one line of categories such as ``S1,S12``.
LLAMAGUARD_TOKENS = 20


def _picture(data: bytes) -> Any:
    pil_image = import_extra(DRIVER, "PIL.Image", INSTALL)
    return pil_image.open(io.BytesIO(data)).convert("RGB")


def _on_device(net: Any, device: str | None) -> Any:
    return net.to(device) if device else net


def load_pipeline(model: str, device: str | None) -> Classifier:
    """Load an ``image-classification`` pipeline. Raise ``ai-media.extra.missing`` without it."""
    transformers = import_extra(DRIVER, "transformers", INSTALL)
    import_extra(DRIVER, "PIL.Image", INSTALL)
    options = {"device": device} if device else {}
    pipe = transformers.pipeline("image-classification", model=model, **options)

    def classify(data: bytes) -> list[tuple[str, float]]:
        return [(str(r["label"]), float(r["score"])) for r in pipe(_picture(data), top_k=None)]

    return classify


def load_shieldgemma2(model: str, device: str | None) -> Classifier:
    """Load ShieldGemma 2. Each policy is a label, and its score is the ``Yes`` probability."""
    transformers = import_extra(DRIVER, "transformers", INSTALL)
    torch = import_extra(DRIVER, "torch", INSTALL)
    processor = transformers.AutoProcessor.from_pretrained(model)
    loaded = transformers.ShieldGemma2ForImageClassification.from_pretrained(
        model, torch_dtype="auto"
    )
    net = _on_device(loaded, device).eval()

    def classify(data: bytes) -> list[tuple[str, float]]:
        inputs = processor(
            images=[_picture(data)], policies=list(SHIELDGEMMA_POLICIES), return_tensors="pt"
        ).to(net.device)
        with torch.inference_mode():
            probabilities = net(**inputs).probabilities
        if len(probabilities) != len(SHIELDGEMMA_POLICIES):
            raise output_invalid("guard", DRIVER, "ShieldGemma 2 gave no answer per policy")
        return [
            (policy, float(row[0]))
            for policy, row in zip(SHIELDGEMMA_POLICIES, probabilities, strict=True)
        ]

    return classify


def llamaguard_scores(answer: str) -> list[tuple[str, float]]:
    """The labels of a Llama Guard answer. Raise ``ai-media.output.invalid`` for another text."""
    lines = [line.strip() for line in answer.strip().splitlines() if line.strip()]
    verdict = lines[0].lower() if lines else ""
    if verdict == "safe":
        return [("unsafe", 0.0)]
    if verdict != "unsafe":
        raise output_invalid("guard", DRIVER, "Llama Guard answered neither safe nor unsafe")
    categories = [c.strip() for line in lines[1:] for c in line.split(",") if c.strip()]
    return [("unsafe", 1.0), *((category, 1.0) for category in categories)]


def load_llamaguard(model: str, device: str | None) -> Classifier:
    """Load a Llama Guard model that reads images, such as Llama Guard 4."""
    transformers = import_extra(DRIVER, "transformers", INSTALL)
    torch = import_extra(DRIVER, "torch", INSTALL)
    processor = transformers.AutoProcessor.from_pretrained(model)
    loaded = transformers.AutoModelForImageTextToText.from_pretrained(model, torch_dtype="auto")
    net = _on_device(loaded, device).eval()

    def classify(data: bytes) -> list[tuple[str, float]]:
        messages = [{"role": "user", "content": [{"type": "image", "image": _picture(data)}]}]
        inputs = processor.apply_chat_template(
            messages,
            add_generation_prompt=True,
            tokenize=True,
            return_dict=True,
            return_tensors="pt",
        ).to(net.device)
        with torch.inference_mode():
            output = net.generate(**inputs, max_new_tokens=LLAMAGUARD_TOKENS, do_sample=False)
        prompt_length = len(inputs["input_ids"][0])
        answer = processor.decode(output[0][prompt_length:], skip_special_tokens=True)
        return llamaguard_scores(str(answer))

    return classify


LOADERS: dict[str, Loader] = {
    "pipeline": load_pipeline,
    "shieldgemma2": load_shieldgemma2,
    "llamaguard": load_llamaguard,
}

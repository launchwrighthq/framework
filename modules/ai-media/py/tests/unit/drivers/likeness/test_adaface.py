import sys
import types
from collections.abc import Sequence
from typing import Any

import pytest
from launchwright.ai_media import AdaFaceLikenessDriver, AiMedia
from launchwright.ai_media.drivers.likeness.adaface import AdaFaceConfig, load_adaface
from launchwright.ai_media.testing import FACE_A, FACE_B, raises

MODEL = "models/adaface_ir101.onnx"


class Pixels:
    """Stands in for a numpy array and records each operation on it."""

    def __init__(self, ops: Sequence[str] = ()) -> None:
        self.ops = list(ops)

    def _then(self, op: str) -> "Pixels":
        return Pixels([*self.ops, op])

    def astype(self, dtype: str) -> "Pixels":
        return self._then(f"astype {dtype}")

    def __truediv__(self, value: float) -> "Pixels":
        return self._then(f"/ {value}")

    def __sub__(self, value: float) -> "Pixels":
        return self._then(f"- {value}")

    def transpose(self, *axes: int) -> "Pixels":
        return self._then(f"transpose {axes}")

    def __getitem__(self, key: object) -> "Pixels":
        return self._then("batch")


class Face:
    def __init__(self, kps: str) -> None:
        self.kps = kps


def fake_modules(monkeypatch: pytest.MonkeyPatch, calls: list[Any]) -> None:
    """Put stand-ins of insightface, onnxruntime, cv2 and numpy in ``sys.modules``."""

    class FaceAnalysis:
        def __init__(self, **kwargs: Any) -> None:
            calls.append(("FaceAnalysis", kwargs))

        def prepare(self, **kwargs: Any) -> None:
            calls.append(("prepare", kwargs))

        def get(self, image: str) -> list[Face]:
            return [] if image == "blank" else [Face("left"), Face("right")]

    class Session:
        def __init__(self, path: str, providers: list[str]) -> None:
            calls.append(("InferenceSession", path, providers))

        def get_inputs(self) -> list[Any]:
            return [types.SimpleNamespace(name="input.1")]

        def run(self, outputs: None, feed: dict[str, Pixels]) -> list[list[list[float]]]:
            calls.append(("run", feed["input.1"].ops))
            return [[[0.6, 0.8]]]

    def norm_crop(image: str, *, landmark: str, image_size: int) -> Pixels:
        calls.append(("norm_crop", landmark, image_size))
        return Pixels()

    def imdecode(buffer: bytes, flag: int) -> str | None:
        return {FACE_A: "face", FACE_B: "blank"}.get(buffer)

    modules = {
        "insightface": {},
        "insightface.app": {"FaceAnalysis": FaceAnalysis},
        "insightface.utils": {},
        "insightface.utils.face_align": {"norm_crop": norm_crop},
        "onnxruntime": {"InferenceSession": Session},
        "cv2": {"imdecode": imdecode, "IMREAD_COLOR": 1},
        "numpy": {"frombuffer": lambda data, dtype: data, "uint8": "uint8", "float32": "float32"},
    }
    for name, attrs in modules.items():
        module = types.ModuleType(name)
        for key, value in attrs.items():
            setattr(module, key, value)
        monkeypatch.setitem(sys.modules, name, module)


def test_the_loader_aligns_each_face_and_runs_the_onnx_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[Any] = []
    fake_modules(monkeypatch, calls)
    embed = load_adaface(MODEL, AdaFaceConfig(model=MODEL, det_size=320, providers=("CPU",)))
    assert embed(FACE_A) == [[0.6, 0.8], [0.6, 0.8]]
    assert embed(FACE_B) == []
    assert calls[:3] == [
        (
            "FaceAnalysis",
            {"name": "buffalo_l", "allowed_modules": ["detection"], "providers": ["CPU"]},
        ),
        ("prepare", {"ctx_id": 0, "det_size": (320, 320)}),
        ("InferenceSession", MODEL, ["CPU"]),
    ]
    assert calls[3] == ("norm_crop", "left", 112)
    assert calls[4] == (
        "run",
        ["astype float32", "/ 255.0", "- 0.5", "/ 0.5", "transpose (2, 0, 1)", "batch"],
    )


def test_the_loader_refuses_bytes_that_are_no_image(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_modules(monkeypatch, [])
    embed = load_adaface(MODEL, AdaFaceConfig(model=MODEL))
    raises("ai-media.input.invalid", lambda: embed(b"plain bytes"))


def test_without_onnxruntime_the_first_call_names_the_packages(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A None entry in sys.modules makes the import fail, as when the package is not installed.
    monkeypatch.setitem(sys.modules, "insightface", None)
    config = AdaFaceConfig(model=MODEL)
    error = raises("ai-media.extra.missing", lambda: load_adaface(MODEL, config))
    assert "adaface" in str(error)


def test_loads_each_onnx_file_once_with_its_own_threshold() -> None:
    loaded: list[str] = []

    def factory(path: str, config: AdaFaceConfig) -> Any:
        loaded.append(path)
        return lambda data: [[1.0, 0.0]] if data == FACE_A else [[0.5, 0.5]]

    driver = AdaFaceLikenessDriver({"model": MODEL}, embedder_factory=factory)
    result = driver.compare(FACE_A, FACE_B)
    driver.compare(FACE_A, FACE_B, model="models/other.onnx")
    driver.compare(FACE_A, FACE_A)
    assert loaded == [MODEL, "models/other.onnx"]
    assert (result.threshold, result.score, result.match) == (0.4, 0.707107, True)


def test_the_config_needs_the_onnx_file() -> None:
    with pytest.raises(ValueError, match="model"):
        AdaFaceLikenessDriver({})


def test_ai_media_builds_adaface_as_a_likeness_driver() -> None:
    media = AiMedia({"likeness": {"default": "adaface", "drivers": {"adaface": {"model": MODEL}}}})
    media.check_drivers()
    driver = media.likeness.driver()
    assert isinstance(driver, AdaFaceLikenessDriver)
    assert driver.capabilities == frozenset({"face"})

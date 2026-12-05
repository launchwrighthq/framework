import sys
import types
from pathlib import Path
from typing import Any

import pytest
from launchwright.ai_media import DetectedFace, InsightFaceLikenessDriver
from launchwright.ai_media.drivers.likeness.insightface import InsightFaceConfig, load_insightface
from launchwright.ai_media.testing import FACE_A, FACE_B, raises


class Face:
    """Stands in for an InsightFace face. A missing attribute reads as None, as there."""

    def __init__(self, **attrs: Any) -> None:
        self.__dict__.update(attrs)

    def __getattr__(self, name: str) -> None:
        return None


FOUND = [
    Face(bbox=[10.5, 20.0, 110.0, 140.25], age=31, normed_embedding=[0.6, 0.8]),
    Face(bbox=[200, 40, 260, 120], normed_embedding=[1.0, 0.0]),
]


def fake_modules(monkeypatch: pytest.MonkeyPatch, calls: list[Any]) -> None:
    """Put stand-ins of insightface, cv2 and numpy in ``sys.modules``."""

    class FaceAnalysis:
        def __init__(self, **kwargs: Any) -> None:
            calls.append(("FaceAnalysis", kwargs))

        def prepare(self, **kwargs: Any) -> None:
            calls.append(("prepare", kwargs))

        def get(self, image: str) -> list[Face]:
            return [] if image == "blank" else FOUND

    def imdecode(buffer: bytes, flag: int) -> str | None:
        return {FACE_A: "face", FACE_B: "blank"}.get(buffer)

    modules = {
        "insightface": {},
        "insightface.app": {"FaceAnalysis": FaceAnalysis},
        "cv2": {"imdecode": imdecode, "IMREAD_COLOR": 1},
        "numpy": {"frombuffer": lambda data, dtype: data, "uint8": "uint8"},
    }
    for name, attrs in modules.items():
        module = types.ModuleType(name)
        for key, value in attrs.items():
            setattr(module, key, value)
        monkeypatch.setitem(sys.modules, name, module)


@pytest.fixture
def pack(tmp_path: Path) -> Path:
    folder = tmp_path / "sets" / "portraits" / "antelopev2"
    folder.mkdir(parents=True)
    (folder / "scrfd_10g_bnkps.onnx").write_bytes(b"onnx")
    return folder


def test_the_loader_gives_a_pack_folder_to_insightface_as_an_absolute_path(
    monkeypatch: pytest.MonkeyPatch, pack: Path
) -> None:
    calls: list[Any] = []
    fake_modules(monkeypatch, calls)
    monkeypatch.chdir(pack.parent)
    config = InsightFaceConfig(model="./antelopev2", providers=("CPU",), root="/weights")
    load_insightface(config.model, config)
    assert calls == [
        ("FaceAnalysis", {"name": str(pack.resolve()), "providers": ["CPU"], "root": "/weights"}),
        ("prepare", {"ctx_id": 0, "det_size": (640, 640)}),
    ]


def test_the_loader_keeps_a_pack_name_for_the_lookup_under_the_root(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[Any] = []
    fake_modules(monkeypatch, calls)
    load_insightface("buffalo_l", InsightFaceConfig(providers=("CPU",)))
    assert calls[0] == ("FaceAnalysis", {"name": "buffalo_l", "providers": ["CPU"]})


def test_the_loader_refuses_a_pack_folder_that_is_missing_or_holds_no_onnx_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    calls: list[Any] = []
    fake_modules(monkeypatch, calls)
    config = InsightFaceConfig()
    missing = raises(
        "ai-media.input.not_found", lambda: load_insightface(str(tmp_path / "none"), config)
    )
    assert missing.context["path"] == str((tmp_path / "none").resolve())
    raises("ai-media.input.invalid", lambda: load_insightface(str(tmp_path), config))
    assert calls == []


def test_faces_gives_the_box_and_the_age_beside_each_embedding(
    monkeypatch: pytest.MonkeyPatch, pack: Path
) -> None:
    fake_modules(monkeypatch, [])
    driver = InsightFaceLikenessDriver({"model": str(pack)})
    assert driver.faces(FACE_A) == [
        DetectedFace(embedding=[0.6, 0.8], box=(10.5, 20.0, 110.0, 140.25), age=31),
        DetectedFace(embedding=[1.0, 0.0], box=(200.0, 40.0, 260.0, 120.0), age=None),
    ]
    assert driver.faces(FACE_B) == []
    result = driver.compare(FACE_A, FACE_A)
    assert (result.score, result.reference_count) == (1.0, 2)


def test_faces_refuses_an_embedder_that_gives_embeddings_only() -> None:
    driver = InsightFaceLikenessDriver(
        {}, embedder_factory=lambda name, config: lambda data: [[1.0, 0.0]]
    )
    error = raises("ai-media.capability.missing", lambda: driver.faces(FACE_A))
    assert error.context["capability"] == "faces"

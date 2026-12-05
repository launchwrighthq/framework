import sys
from collections.abc import Sequence
from pathlib import Path

import pytest
from launchwright.ai_media import (
    AdaFaceLikenessDriver,
    AiMedia,
    AiMediaProvider,
    FakeLikenessDriver,
    InsightFaceLikenessDriver,
)
from launchwright.ai_media.drivers.likeness.contract import Embedding, cosine, likeness_of
from launchwright.ai_media.drivers.likeness.fake import BLANK, hash_embedding
from launchwright.ai_media.drivers.likeness.insightface import InsightFaceConfig, load_insightface
from launchwright.ai_media.testing import FACE_A, LIKENESS_CONTRACT, raises
from launchwright.kernel import make_container
from launchwright.kernel.testing import contract_tests


class FaceModel:
    """Stands in for a prepared InsightFace pack: a hash vector per image, none for a black one."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.seen = 0

    def __call__(self, data: bytes) -> Sequence[Embedding]:
        self.seen += 1
        return [] if data == BLANK else [hash_embedding(data, 512)]


def make_insightface() -> InsightFaceLikenessDriver:
    return InsightFaceLikenessDriver({}, embedder_factory=lambda name, cfg: FaceModel(name))


test_fake = contract_tests(LIKENESS_CONTRACT, FakeLikenessDriver)
def make_adaface() -> AdaFaceLikenessDriver:
    return AdaFaceLikenessDriver(
        {"model": "models/adaface_ir101.onnx"}, embedder_factory=lambda path, cfg: FaceModel(path)
    )


test_insightface = contract_tests(LIKENESS_CONTRACT, make_insightface)
test_adaface = contract_tests(LIKENESS_CONTRACT, make_adaface)


def test_insightface_loads_each_pack_once_and_takes_the_best_pair() -> None:
    loaded: list[str] = []

    def factory(name: str, cfg: InsightFaceConfig) -> FaceModel:
        loaded.append(f"{name}/{cfg.det_size}")
        return FaceModel(name)

    driver = InsightFaceLikenessDriver({"detSize": 320, "threshold": 0.6}, embedder_factory=factory)
    first = driver.compare(FACE_A, FACE_A)
    driver.compare(FACE_A, FACE_A, model="antelopev2")
    driver.compare(FACE_A, FACE_A)
    assert loaded == ["buffalo_l/320", "antelopev2/320"]
    assert (first.threshold, first.score, first.match) == (0.6, 1.0, True)


def test_the_best_pair_decides_and_a_negative_cosine_counts_as_zero() -> None:
    group = [[1.0, 0.0], [0.0, 1.0]]
    result = likeness_of("x", "face", group, [[0.0, 2.0]], 0.9)
    assert (result.score, result.match, result.reference_count) == (1.0, True, 2)
    assert likeness_of("x", "face", [[1.0, 0.0]], [[-1.0, 0.0]], 0.5).score == 0.0
    assert cosine([0.0, 0.0], [1.0, 1.0]) == 0.0
    raises("ai-media.output.invalid", lambda: cosine([1.0], [1.0, 0.0]))


def test_insightface_config_refuses_a_threshold_outside_0_to_1() -> None:
    with pytest.raises(ValueError, match="threshold"):
        InsightFaceLikenessDriver({"threshold": 2})


async def test_ai_media_compares_with_the_default_likeness_driver() -> None:
    container = make_container([AiMediaProvider()], {"ai-media": {"likeness": {"default": "fake"}}})
    media = await container.get(AiMedia)
    assert media.compare_likeness(FACE_A, FACE_A).match
    assert not media.compare_likeness(FACE_A, b"another face").match
    await container.close()


def test_without_insightface_the_first_call_names_the_packages(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A None entry in sys.modules makes the import fail, as when the package is not installed.
    monkeypatch.setitem(sys.modules, "insightface", None)
    error = raises(
        "ai-media.extra.missing", lambda: load_insightface("buffalo_l", InsightFaceConfig())
    )
    assert "insightface" in str(error)

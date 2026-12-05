"""``service_version``: ``<contract>-<weights12>-<code12>``, each part moved only by its input."""

from __future__ import annotations

from pathlib import Path

import pytest
from launchwright.gpu_image import (
    code_manifest,
    code_tree,
    digest,
    load_recipes,
    service_version,
    weights_manifest,
)
from launchwright.kernel import LaunchwrightError
from launchwright.weights import WeightsLock, parse_lock

SERVICES = """
[service."speech.transcribe"]
contract = 3
weights = ["whisper"]
paths = ["src/app/speech"]

[service."speech.align"]
contract = 1
paths = ["src/app/align"]
"""


def lock(whisper: str = "a", other: str = "b") -> WeightsLock:
    return parse_lock(
        f"""
version = 1

[[set]]
name = "whisper"
source = "hf:example/whisper@1"
files = [{{ path = "model.bin", size = 4, sha256 = "{whisper * 64}" }}]

[[set]]
name = "other"
source = "hf:example/other@1"
files = [{{ path = "model.bin", size = 4, sha256 = "{other * 64}" }}]
"""
    )


@pytest.fixture
def services(project: Path) -> Path:
    images = project / "gpu" / "images.toml"
    images.write_text(images.read_text(encoding="utf-8") + SERVICES, encoding="utf-8")
    for name in ("speech", "align"):
        folder = project / "src" / "app" / name
        folder.mkdir(parents=True)
        (folder / "run.py").write_text(f"NAME = '{name}'\n", encoding="utf-8")
    return project


def parts(project: Path, weights: WeightsLock, service: str = "speech.transcribe") -> list[str]:
    return service_version(load_recipes(project), service, weights).split("-")


def test_joins_the_contract_with_12_hex_of_weights_and_code(services: Path) -> None:
    weights = digest(weights_manifest([lock().get("whisper")]))
    code = digest(code_manifest(code_tree(services, ["src/app/speech"])))
    assert parts(services, lock()) == ["3", weights, code]


def test_moves_only_weights12_when_a_named_weights_entry_changes(services: Path) -> None:
    before = parts(services, lock())
    after = parts(services, lock(whisper="c"))
    assert after[0] == before[0]
    assert after[1] != before[1]
    assert after[2] == before[2]


def test_keeps_the_version_when_a_set_that_the_service_does_not_name_changes(
    services: Path,
) -> None:
    assert parts(services, lock(other="c")) == parts(services, lock())


def test_moves_only_code12_when_a_file_of_the_service_paths_changes(services: Path) -> None:
    before = parts(services, lock())
    (services / "src" / "app" / "speech" / "run.py").write_text("NAME = 'x'\n", encoding="utf-8")
    after = parts(services, lock())
    assert after[:2] == before[:2]
    assert after[2] != before[2]


def test_keeps_the_version_when_a_file_outside_the_service_paths_changes(
    services: Path,
) -> None:
    before = parts(services, lock())
    (services / "src" / "app" / "align" / "run.py").write_text("NAME = 'y'\n", encoding="utf-8")
    assert parts(services, lock()) == before


def test_needs_no_lock_for_a_service_without_weights(services: Path) -> None:
    contract, weights, _ = service_version(load_recipes(services), "speech.align", None).split("-")
    assert contract == "1"
    assert weights == parts(services, lock(), "speech.align")[1]


def test_refuses_a_service_with_weights_and_no_lock(services: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        service_version(load_recipes(services), "speech.transcribe", None)
    assert info.value.code == "gpu-image.service.weights"


def test_refuses_an_unknown_service(services: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        service_version(load_recipes(services), "image.generate", lock())
    assert info.value.code == "gpu-image.service.unknown"

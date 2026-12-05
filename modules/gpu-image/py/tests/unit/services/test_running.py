"""``running_code``: the overlay that ``current`` points at, then ``image.json``, then ``dev``."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from launchwright.gpu_image import RunningCode, read_image_file, running_code
from launchwright.kernel import LaunchwrightError

BASE = "b" * 12
IMAGE_CODE = "c" * 12
OVERLAY_CODE = "d" * 12
IMAGE_RELEASE = "1842-a1b2c3d"
OVERLAY_RELEASE = "1850-0f0f0f0"


def write_image(root: Path, **fields: str) -> None:
    root.mkdir(parents=True, exist_ok=True)
    (root / "image.json").write_text(json.dumps(fields) + "\n", encoding="utf-8")


def point_current(root: Path, code: str, manifest: dict[str, object] | None = None) -> None:
    release = root / "releases" / code
    release.mkdir(parents=True, exist_ok=True)
    if manifest is not None:
        (release / "lw-overlay.json").write_text(json.dumps(manifest), encoding="utf-8")
    (root / "current").unlink(missing_ok=True)
    (root / "current").symlink_to(f"releases/{code}")


def image_root(tmp_path: Path) -> Path:
    root = tmp_path / "lw"
    write_image(root, target="gpu", base=BASE, code=IMAGE_CODE, release=IMAGE_RELEASE)
    point_current(root, IMAGE_CODE)
    return root


def test_reads_dev_for_every_field_with_no_file(tmp_path: Path) -> None:
    assert running_code(tmp_path) == RunningCode("dev", "dev", "dev", "dev")


def test_reads_the_image_file_when_current_is_the_image_code(tmp_path: Path) -> None:
    root = image_root(tmp_path)
    assert running_code(root) == RunningCode("gpu", BASE, IMAGE_CODE, IMAGE_RELEASE)


def test_prefers_the_overlay_that_current_points_at(tmp_path: Path) -> None:
    root = image_root(tmp_path)
    manifest = {"version": 1, "target": "gpu", "base": BASE, "code": OVERLAY_CODE}
    point_current(root, OVERLAY_CODE, {**manifest, "release": OVERLAY_RELEASE})
    assert running_code(root) == RunningCode("gpu", BASE, OVERLAY_CODE, OVERLAY_RELEASE)


def test_gives_dev_for_an_overlay_with_no_release(tmp_path: Path) -> None:
    root = image_root(tmp_path)
    point_current(root, OVERLAY_CODE, {"target": "gpu", "base": BASE, "code": OVERLAY_CODE})
    assert running_code(root).as_dict() == {
        "target": "gpu",
        "base": BASE,
        "code": OVERLAY_CODE,
        "release": "dev",
    }


def test_takes_target_and_base_of_a_base_image_and_dev_for_the_rest(tmp_path: Path) -> None:
    root = tmp_path / "lw"
    write_image(root, target="gpu", base=BASE)
    assert running_code(root) == RunningCode("gpu", BASE, "dev", "dev")


def test_refuses_an_image_file_with_a_bad_release(tmp_path: Path) -> None:
    root = tmp_path / "lw"
    write_image(root, target="gpu", base=BASE, code=IMAGE_CODE, release="main")
    with pytest.raises(LaunchwrightError) as info:
        running_code(root)
    assert info.value.code == "gpu-image.identity.invalid"
    assert info.value.context["fields"] == ["release"]


def test_read_image_file_gives_none_for_a_missing_file(tmp_path: Path) -> None:
    assert read_image_file(tmp_path / "image.json") is None

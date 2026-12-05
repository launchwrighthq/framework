from pathlib import Path

import pytest
from launchwright.gpu_image import (
    BuildRequest,
    FakeDockerClient,
    GpuImages,
    GpuImageSettings,
    ImageFile,
)

from ...support.command import REPO, config, files, run


def test_build_prints_the_report_and_the_tags(project: Path, tmp_path: Path) -> None:
    docker = FakeDockerClient(build_files=files)
    cfg = config(project, tmp_path / "store")
    code, out = run(
        "--config", str(cfg), "--root", str(project), "build", "gpu", "--push", docker=docker
    )
    assert code == 0, out
    lines = out.splitlines()
    assert lines[0].startswith(f"guard {REPO}-gpu:img-")
    assert lines[0].endswith("(untrusted): clean, 1 files read")
    assert lines[1].startswith(f"pushed gpu {REPO}-gpu:base-")


def test_a_refused_build_exits_1(
    project: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    def dirty(request: BuildRequest) -> list[ImageFile]:
        return [ImageFile("l0", "app/.env", 10)]

    cfg = config(project, tmp_path / "store")
    code, _ = run(
        "--config",
        str(cfg),
        "--root",
        str(project),
        "build",
        docker=FakeDockerClient(build_files=dirty),
    )
    assert code == 1
    assert "error gpu-image.guard.refused" in capsys.readouterr().err


def test_pull_and_prune(project: Path, tmp_path: Path) -> None:
    cfg = config(project, tmp_path / "store")
    docker = FakeDockerClient()
    gpu = GpuImages(
        GpuImageSettings.model_validate({"repository": REPO, "root": str(project)}), docker
    )
    tags = gpu.tags("gpu")
    docker.seed(tags.base_ref, remote=True)
    code, out = run("--config", str(cfg), "--root", str(project), "pull", "gpu", docker=docker)
    assert code == 0
    assert out.splitlines() == [
        f"base {tags.base_ref}",
        f"code {tags.code} comes from an overlay or a mount",
    ]
    code, out = run("--config", str(cfg), "--root", str(project), "prune", docker=docker)
    assert code == 0
    assert out.splitlines() == [
        "pruned gpu: 0 removed, 1 kept",
        "pruned gpu-trusted: 0 removed, 0 kept",
    ]


def test_pull_of_nothing_exits_1(
    project: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cfg = config(project, tmp_path / "store")
    code, _ = run("--config", str(cfg), "--root", str(project), "pull", "gpu")
    assert code == 1
    assert "gpu-image.pull.missing" in capsys.readouterr().err


def test_update_needs_a_target_or_host(
    project: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cfg = config(project, tmp_path / "store")
    code, _ = run("--config", str(cfg), "update")
    assert code == 2
    assert "gpu-image.update.target" in capsys.readouterr().err


def test_bad_config_exits_2(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code, _ = run("--config", str(tmp_path / "none.toml"), "prune")
    assert code == 2
    assert "gpu-image.config.invalid" in capsys.readouterr().err
    empty = tmp_path / "empty.toml"
    empty.write_text("")
    code, _ = run("--config", str(empty), "prune")
    assert code == 2
    assert "gpu-image.repository" in capsys.readouterr().err


def test_storage_manager_is_built_from_the_config(project: Path, tmp_path: Path) -> None:
    store = tmp_path / "store"
    cfg = config(project, store)
    code, _ = run("--config", str(cfg), "--root", str(project), "update", "gpu-trusted")
    assert code == 0
    assert len(list((store / "gpu-overlays" / "gpu-trusted").rglob("target.json"))) == 1

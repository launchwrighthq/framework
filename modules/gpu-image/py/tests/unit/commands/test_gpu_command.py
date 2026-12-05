import io
from pathlib import Path

import pytest
from launchwright.gpu_image import (
    BuildRequest,
    FakeDockerClient,
    GpuImages,
    GpuImageSettings,
    ImageFile,
    main,
)

from ...support.command import REPO, config, files, run
from ...support.project import TRUSTED_REPO, UNTRUSTED_REPO

RELEASE = "1842-a1b2c3d"


def build(
    project: Path, cfg: Path, *argv: str, env: dict[str, str] | None = None
) -> tuple[int, str, list[BuildRequest]]:
    """Run ``lw-gpu build`` on a fake docker. Return the exit code, the output and each build."""
    seen: list[BuildRequest] = []

    def record(request: BuildRequest) -> list[ImageFile]:
        seen.append(request)
        return files(request)

    out = io.StringIO()
    code = main(
        ["--config", str(cfg), "--root", str(project), "build", *argv],
        out=out,
        docker=FakeDockerClient(build_files=record),
        env=env or {},
    )
    return code, out.getvalue(), seen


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


def test_build_writes_the_release_option_into_the_image_build_argument(
    project: Path, tmp_path: Path
) -> None:
    cfg = config(project, tmp_path / "store")
    code, out, seen = build(
        project, cfg, "gpu", "--release", RELEASE, env={"LW_RELEASE": "7-0000000"}
    )
    assert code == 0, out
    assert [(r.target, dict(r.build_args)) for r in seen] == [
        ("deps", {}),
        ("image", {"LW_RELEASE": RELEASE}),
    ]


def test_build_reads_the_release_from_the_env_and_then_takes_dev(
    project: Path, tmp_path: Path
) -> None:
    cfg = config(project, tmp_path / "store")
    _, _, from_env = build(project, cfg, "gpu", env={"LW_RELEASE": RELEASE})
    assert dict(from_env[1].build_args) == {"LW_RELEASE": RELEASE}
    _, _, default = build(project, cfg, "gpu", env={"LW_RELEASE": ""})
    assert dict(default[1].build_args) == {"LW_RELEASE": "dev"}


def test_build_refuses_a_release_that_is_no_release_id(
    project: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cfg = config(project, tmp_path / "store")
    code, _, seen = build(project, cfg, "gpu", "--release", "main")
    assert (code, seen) == (2, [])
    assert "error gpu-image.release.invalid" in capsys.readouterr().err


def test_build_passes_each_cache_reference_to_the_driver(project: Path, tmp_path: Path) -> None:
    cfg = config(project, tmp_path / "store")
    first = "type=registry,ref=registry.invalid/acme/cache:gpu"
    second = "type=local,src=/var/cache/lw"
    sink = f"{first},mode=max"
    code, out, seen = build(
        project,
        cfg,
        "gpu",
        "--cache-from",
        first,
        "--cache-from",
        second,
        "--cache-to",
        sink,
    )
    assert code == 0, out
    assert {(r.cache_from, r.cache_to) for r in seen} == {((first, second), (sink,))}


def test_build_of_one_variant_names_it_in_the_output_line(
    pool_project: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cfg = config(pool_project, tmp_path / "store")
    code, out, _ = build(pool_project, cfg, "pool", "--variant", "untrusted")
    assert code == 0, out
    built = out.splitlines()[-1]
    assert built.startswith(f"built pool untrusted {UNTRUSTED_REPO}:base-")
    code, out, _ = build(pool_project, cfg, "pool")
    assert [line.split(" ")[:3] for line in out.splitlines() if line.startswith("built")] == [
        ["built", "pool", "trusted"],
        ["built", "pool", "untrusted"],
    ]
    assert TRUSTED_REPO in out
    code, _, seen = build(pool_project, cfg, "gpu", "--variant", "untrusted")
    assert (code, seen) == (2, [])
    assert "error gpu-image.target.variant" in capsys.readouterr().err

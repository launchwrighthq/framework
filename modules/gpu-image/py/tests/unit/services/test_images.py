from pathlib import Path

import pytest
from launchwright.gpu_image import (
    BuildRequest,
    CliDockerClient,
    FakeDockerClient,
    GpuImages,
    GpuImageSettings,
    ImageFile,
    ImageIdentity,
    PullMode,
    RunningCode,
    UpdateStatus,
    read_identity,
    running_code,
    service_version,
)
from launchwright.gpu_image.testing import DockerEmulator
from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageManager
from launchwright.weights import load_lock

REPO = "registry.invalid/acme/app"
RELEASE = "1842-a1b2c3d"


def clean_files(request: BuildRequest) -> list[ImageFile]:
    files = [ImageFile("l0", "usr/local/lib/python3.12/site-packages/torch/__init__.py", 100)]
    if request.target == "image":
        files.append(ImageFile("l9", "opt/lw/releases/x/src/app/host.pyc", 50))
    return files


def settings(project: Path, **extra: object) -> GpuImageSettings:
    return GpuImageSettings.model_validate({"repository": REPO, "root": str(project), **extra})


def images(project: Path, docker: object, *, release: str = "dev", **extra: object) -> GpuImages:
    storage = StorageManager({"default": "fake"})
    built = settings(project, **extra)
    return GpuImages(built, docker, storage, release=release)  # type: ignore[arg-type]


def test_build_renders_builds_guards_and_pushes(project: Path) -> None:
    docker = FakeDockerClient(build_files=clean_files)
    gpu = images(project, docker)
    results = gpu.build(["gpu"], push=True)
    assert len(results) == 1
    result = results[0]
    tags = result.tags
    assert result.report.ok
    assert result.dockerfile == project / ".lw" / "gpu-image" / "gpu.Dockerfile"
    assert f"img-{tags.base}-{tags.code}" in result.dockerfile.read_text()
    assert docker.calls == [
        ("build", tags.base_ref, "deps"),
        ("build", tags.image_ref, "image"),
        ("files", tags.image_ref),
        ("push", tags.base_ref),
        ("push", tags.image_ref),
    ]
    assert set(docker.registry) == {tags.base_ref, tags.image_ref}


def test_a_refused_image_is_never_pushed(project: Path) -> None:
    def dirty(request: BuildRequest) -> list[ImageFile]:
        return [*clean_files(request), ImageFile("l9", "opt/lw/releases/x/src/app/host.py", 50)]

    docker = FakeDockerClient(build_files=dirty)
    with pytest.raises(LaunchwrightError) as info:
        images(project, docker).build(["gpu"], push=True)
    assert info.value.code == "gpu-image.guard.refused"
    assert "python_source: /opt/lw/releases/x/src/app/host.py" in info.value.message
    assert not [call for call in docker.calls if call[0] == "push"]
    assert docker.registry == {}
    # The trusted target keeps its sources and passes.
    assert images(project, docker).build(["gpu-trusted"])[0].report.ok


def test_build_through_the_cli_driver(project: Path) -> None:
    emulator = DockerEmulator(build_files=clean_files)
    gpu = images(project, CliDockerClient(runner=emulator))
    result = gpu.build()
    assert [r.target for r in result] == ["gpu", "gpu-trusted"]
    builds = [call for call in emulator.calls if call[1] == "build"]
    assert builds[0][2:4] == ["--file", str(project / ".lw/gpu-image/gpu.Dockerfile")]
    assert builds[0][-1] == str(project)
    assert "--target" in builds[0]
    assert builds[0][builds[0].index("--target") + 1] == "deps"


def test_no_target_is_an_error(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        images(tmp_path, FakeDockerClient()).build()
    assert info.value.code == "gpu-image.target.none"
    with pytest.raises(LaunchwrightError):
        images(tmp_path, FakeDockerClient()).build(["none"])


def test_pull_and_prune_use_the_settings(project: Path) -> None:
    docker = FakeDockerClient()
    gpu = images(project, docker, keep=0, localTag="live")
    tags = gpu.tags("gpu")
    old = f"{tags.repository}:img-aaaaaaaaaaaa-bbbbbbbbbbbb"
    docker.seed(old)
    docker.seed(tags.image_ref, remote=True)
    result = gpu.pull("gpu")
    assert result.mode is PullMode.IMAGE
    assert result.local_ref == f"{tags.repository}:live"
    assert result.prune.removed == [old]
    assert (project / ".lw" / "gpu-image" / "pull.lock").is_file()
    docker.seed(old)
    assert gpu.prune(["gpu"])["gpu"].removed == [old]


def test_publish_then_apply_on_a_host(project: Path, tmp_path: Path) -> None:
    gpu = images(project, FakeDockerClient())
    with pytest.raises(LaunchwrightError) as info:
        gpu.publish("gpu")
    assert info.value.code == "gpu-image.overlay.untrusted"
    ref = gpu.publish("gpu-trusted")
    tags = gpu.tags("gpu-trusted")
    assert (ref.base, ref.code) == (tags.base, tags.code)

    host_root = tmp_path / "host"
    host_root.mkdir()
    (host_root / "image.json").write_text(f'{{"base": "{tags.base}", "target": "gpu-trusted"}}\n')
    identity = gpu.identity(host_root)
    assert identity == ImageIdentity("gpu-trusted", tags.base)
    result = gpu.apply(identity, restart=lambda: None, health=lambda _: True, root=host_root)
    assert result.status is UpdateStatus.CONFIRMED
    assert (host_root / "current" / "src" / "app" / "host.py").is_file()
    with pytest.raises(LaunchwrightError) as info:
        gpu.apply(
            ImageIdentity("gpu", tags.base),
            restart=lambda: None,
            health=lambda _: True,
            root=host_root,
        )
    assert info.value.code == "gpu-image.overlay.missing"


def test_bytecode_publish_serves_an_untrusted_target(project: Path) -> None:
    gpu = images(project, FakeDockerClient(), overlay={"bytecode": True, "prefix": "ovl/"})
    ref = gpu.publish("gpu")
    assert ref.bytecode
    assert ref.key.startswith("ovl/gpu/")


def test_overlay_without_storage_is_an_error(project: Path) -> None:
    gpu = GpuImages(settings(project), FakeDockerClient())
    with pytest.raises(LaunchwrightError) as info:
        gpu.publish("gpu-trusted")
    assert info.value.code == "gpu-image.overlay.storage"


def test_read_identity_refuses_a_bad_file(tmp_path: Path) -> None:
    for text in ("", '{"target": "gpu"}', '{"target": "gpu", "base": "x"}'):
        path = tmp_path / "image.json"
        path.write_text(text)
        with pytest.raises(LaunchwrightError) as info:
            read_identity(path)
        assert info.value.code == "gpu-image.identity.invalid"


def test_build_gives_the_image_stage_the_release_build_arg(project: Path) -> None:
    seen: list[BuildRequest] = []

    def record(request: BuildRequest) -> list[ImageFile]:
        seen.append(request)
        return clean_files(request)

    images(project, FakeDockerClient(build_files=record), release=RELEASE).build(["gpu"])
    assert [(r.target, dict(r.build_args)) for r in seen] == [
        ("deps", {}),
        ("image", {"LW_RELEASE": RELEASE}),
    ]


def test_refuses_a_release_that_is_not_a_release_id(project: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        images(project, FakeDockerClient(), release="main")
    assert info.value.code == "gpu-image.release.invalid"


def test_an_applied_overlay_names_its_code_and_release_to_the_reader(
    project: Path, tmp_path: Path
) -> None:
    gpu = images(project, FakeDockerClient(), release=RELEASE)
    tags = gpu.tags("gpu-trusted")
    host_root = tmp_path / "host"
    host_root.mkdir()
    image_code = "e" * 12
    (host_root / "image.json").write_text(
        f'{{"base": "{tags.base}", "code": "{image_code}", "release": "1-0000000", '
        '"target": "gpu-trusted"}\n'
    )
    gpu.publish("gpu-trusted")
    gpu.apply(gpu.identity(host_root), restart=lambda: None, health=lambda _: True, root=host_root)
    assert running_code(host_root) == RunningCode("gpu-trusted", tags.base, tags.code, RELEASE)


def test_service_version_reads_the_weights_lock_of_the_settings(project: Path) -> None:
    images_toml = project / "gpu" / "images.toml"
    images_toml.write_text(
        images_toml.read_text(encoding="utf-8")
        + '[service.speech]\ncontract = 4\nweights = ["whisper"]\npaths = ["src"]\n',
        encoding="utf-8",
    )
    sha = "f" * 64
    (project / "models.lock").write_text(
        'version = 1\n\n[[set]]\nname = "whisper"\nsource = "hf:x@1"\n'
        f'files = [{{ path = "m.bin", size = 1, sha256 = "{sha}" }}]\n',
        encoding="utf-8",
    )
    gpu = images(project, FakeDockerClient(), weightsLock="models.lock")
    version = gpu.service_version("speech")
    assert version == service_version(gpu.recipes(), "speech", load_lock(project / "models.lock"))
    assert version.startswith("4-")

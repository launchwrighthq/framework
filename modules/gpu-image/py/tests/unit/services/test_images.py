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
from launchwright.weights import load_lock, parse_lock

from ...support.project import TRUSTED_REPO, UNTRUSTED_REPO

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


def source_files(request: BuildRequest) -> list[ImageFile]:
    """The files of an image that keeps the ``.py`` sources of the code."""
    files = clean_files(request)
    if request.target == "image":
        files.append(ImageFile("l9", "opt/lw/releases/x/src/app/host.py", 50))
    return files


def test_build_gives_each_variant_its_dockerfile_repository_and_guard_policy(
    pool_project: Path,
) -> None:
    def files(request: BuildRequest) -> list[ImageFile]:
        trusted = request.dockerfile.name == "pool.trusted.Dockerfile"
        return source_files(request) if trusted else clean_files(request)

    docker = FakeDockerClient(build_files=files)
    gpu = images(pool_project, docker)
    assert gpu.variants("pool") == ("trusted", "untrusted")
    assert gpu.variants("gpu") == ()
    trusted, untrusted = gpu.build(["pool"], push=True)
    out = pool_project / ".lw" / "gpu-image"
    assert (trusted.variant, trusted.dockerfile) == ("trusted", out / "pool.trusted.Dockerfile")
    assert (untrusted.variant, untrusted.dockerfile) == (
        "untrusted",
        out / "pool.untrusted.Dockerfile",
    )
    assert (trusted.report.trusted, untrusted.report.trusted) == (True, False)
    assert (trusted.tags.base, trusted.tags.code) == (untrusted.tags.base, untrusted.tags.code)
    assert trusted.tags.repository == TRUSTED_REPO
    assert untrusted.tags.repository == UNTRUSTED_REPO
    # Every variant passes the guard before the first push.
    assert docker.calls == [
        ("build", trusted.tags.base_ref, "deps"),
        ("build", trusted.tags.image_ref, "image"),
        ("files", trusted.tags.image_ref),
        ("build", untrusted.tags.base_ref, "deps"),
        ("build", untrusted.tags.image_ref, "image"),
        ("files", untrusted.tags.image_ref),
        ("push", trusted.tags.base_ref),
        ("push", trusted.tags.image_ref),
        ("push", untrusted.tags.base_ref),
        ("push", untrusted.tags.image_ref),
    ]


def test_refuses_an_untrusted_variant_that_holds_sources_and_pushes_no_variant(
    pool_project: Path,
) -> None:
    docker = FakeDockerClient(build_files=source_files)
    with pytest.raises(LaunchwrightError) as info:
        images(pool_project, docker).build(["pool"], push=True)
    assert info.value.code == "gpu-image.guard.refused"
    assert UNTRUSTED_REPO in info.value.context["ref"]
    assert docker.registry == {}


def test_build_of_one_variant_leaves_the_other_out(pool_project: Path) -> None:
    docker = FakeDockerClient(build_files=clean_files)
    gpu = images(pool_project, docker)
    [result] = gpu.build(["pool"], variant="untrusted")
    assert result.variant == "untrusted"
    assert {call[1].rsplit(":", 1)[0] for call in docker.calls} == {UNTRUSTED_REPO}
    before = list(docker.calls)
    with pytest.raises(LaunchwrightError) as info:
        gpu.build(["pool", "gpu"], variant="untrusted")
    assert info.value.code == "gpu-image.target.variant"
    # No target is built when one of them lacks the variant.
    assert docker.calls == before
    with pytest.raises(LaunchwrightError) as info:
        gpu.tags("pool")
    assert info.value.code == "gpu-image.target.variant"


def test_build_writes_the_weights_lock_without_meta_for_the_deps_stage(
    pool_project: Path,
) -> None:
    gpu = images(pool_project, FakeDockerClient(build_files=clean_files))
    [result] = gpu.build(["pool"], variant="untrusted")
    baked = pool_project / ".lw" / "gpu-image" / "pool.weights.lock"
    text = baked.read_text(encoding="utf-8")
    assert "meta" not in text
    assert "of the pool" not in text
    source = load_lock(pool_project / "weights.lock")
    assert parse_lock(text).get("whisper").digest == source.get("whisper").digest
    assert (
        'COPY [".lw/gpu-image/pool.weights.lock", "/opt/lw/weights.lock"]'
        in result.dockerfile.read_text(encoding="utf-8").splitlines()
    )
    # A meta edit moves neither the tags nor the bytes of the baked file.
    lock = pool_project / "weights.lock"
    lock.write_text(lock.read_text().replace('role = "transcribe"', 'role = "caption"'))
    [again] = gpu.build(["pool"], variant="untrusted")
    assert again.tags == result.tags
    assert baked.read_text(encoding="utf-8") == text


@pytest.mark.parametrize(
    ("ignore", "refused"),
    [(".lw\n", True), (".git\n.lw\n!.lw/gpu-image\n", False)],
)
def test_refuses_a_dockerignore_that_excludes_the_weights_lock_of_the_build(
    pool_project: Path, ignore: str, refused: bool
) -> None:
    (pool_project / ".dockerignore").write_text(ignore, encoding="utf-8")
    docker = FakeDockerClient(build_files=clean_files)
    gpu = images(pool_project, docker)
    if not refused:
        assert len(gpu.build(["pool"])) == 2
        return
    with pytest.raises(LaunchwrightError) as info:
        gpu.build(["pool"])
    assert info.value.code == "gpu-image.recipe.invalid"
    assert ".lw/gpu-image/pool.weights.lock" in info.value.message
    assert docker.calls == []
    # A target that bakes no lock builds with the same file.
    assert gpu.build(["gpu"])[0].report.ok


def test_publish_of_a_target_with_an_untrusted_variant_needs_bytecode(
    pool_project: Path,
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        images(pool_project, FakeDockerClient()).publish("pool")
    assert info.value.code == "gpu-image.overlay.untrusted"
    gpu = images(pool_project, FakeDockerClient(), overlay={"bytecode": True})
    ref = gpu.publish("pool")
    tags = gpu.tags("pool", variant="trusted")
    assert (ref.target, ref.base, ref.code) == ("pool", tags.base, tags.code)


def test_build_gives_each_docker_build_the_cache_references(project: Path) -> None:
    seen: list[BuildRequest] = []

    def record(request: BuildRequest) -> list[ImageFile]:
        seen.append(request)
        return clean_files(request)

    source = "type=registry,ref=registry.invalid/acme/cache:gpu"
    sink = f"{source},mode=max"
    gpu = images(project, FakeDockerClient(build_files=record))
    gpu.build(["gpu"], cache_from=[source], cache_to=[sink])
    assert [(r.target, r.cache_from, r.cache_to) for r in seen] == [
        ("deps", (source,), (sink,)),
        ("image", (source,), (sink,)),
    ]
    with pytest.raises(LaunchwrightError) as info:
        gpu.build(["gpu"], cache_to=[f"{sink}\n--push"])
    assert info.value.code == "gpu-image.build.invalid"


def test_pull_and_prune_read_the_repository_of_each_variant(pool_project: Path) -> None:
    docker = FakeDockerClient()
    gpu = images(pool_project, docker, keep=0)
    tags = gpu.tags("pool", variant="untrusted")
    docker.seed(tags.image_ref, remote=True)
    assert gpu.pull("pool", variant="untrusted").mode is PullMode.IMAGE
    old = f"{TRUSTED_REPO}:img-aaaaaaaaaaaa-bbbbbbbbbbbb"
    docker.seed(old)
    pruned = gpu.prune(["pool"])
    assert sorted(pruned) == ["pool.trusted", "pool.untrusted"]
    assert pruned["pool.trusted"].removed == [old]
    assert pruned["pool.untrusted"].removed == []

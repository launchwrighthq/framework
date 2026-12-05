import fcntl
from pathlib import Path

import pytest
from launchwright.gpu_image import (
    FakeDockerClient,
    ImageFile,
    ImageTags,
    PullMode,
    file_lock,
    pull_image,
)
from launchwright.gpu_image.services.pull import prune
from launchwright.kernel import LaunchwrightError

REPO = "registry.invalid/acme/app-gpu"
TAGS = ImageTags("gpu", REPO, "0123456789ab", "ba9876543210")
GB = 1024**3


def docker(free: int = 100 * GB) -> FakeDockerClient:
    return FakeDockerClient(free=free)


def big(size: int) -> list[ImageFile]:
    return [ImageFile("l1", "opt/x", size)]


def test_pull_takes_the_image_of_the_tree_and_tags_it(tmp_path: Path) -> None:
    client = docker()
    client.seed(TAGS.image_ref, big(9 * GB), remote=True, compressed=6 * GB)
    result = pull_image(client, TAGS, lock=tmp_path / "pull.lock", local_tag="current")
    assert result.mode is PullMode.IMAGE
    assert result.ref == TAGS.image_ref
    assert result.compressed == 6 * GB
    assert not result.needs_overlay
    assert client.inspect(f"{REPO}:current") is not None
    assert ("pull", TAGS.image_ref) in client.calls


def test_pull_falls_back_to_the_base_half(tmp_path: Path) -> None:
    client = docker()
    client.seed(TAGS.base_ref, remote=True)
    result = pull_image(client, TAGS, lock=tmp_path / "pull.lock")
    assert result.mode is PullMode.BASE
    assert result.ref == TAGS.base_ref
    assert result.needs_overlay
    assert result.local_ref is None


def test_a_present_image_is_not_pulled(tmp_path: Path) -> None:
    client = docker()
    client.seed(TAGS.image_ref)
    result = pull_image(client, TAGS, lock=tmp_path / "pull.lock", local_tag="current")
    assert result.mode is PullMode.PRESENT
    assert not [call for call in client.calls if call[0] in ("pull", "compressed_size")]
    assert client.inspect(f"{REPO}:current") is not None


def test_a_present_base_yields_to_a_published_image(tmp_path: Path) -> None:
    client = docker()
    client.seed(TAGS.base_ref)
    client.seed(TAGS.image_ref, remote=True)
    assert pull_image(client, TAGS, lock=tmp_path / "l").mode is PullMode.IMAGE
    other = docker()
    other.seed(TAGS.base_ref)
    result = pull_image(other, TAGS, lock=tmp_path / "l")
    assert result.mode is PullMode.PRESENT
    assert result.needs_overlay


def test_nothing_published_is_refused(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        pull_image(docker(), TAGS, lock=tmp_path / "l")
    assert info.value.code == "gpu-image.pull.missing"
    assert "lw gpu build" in info.value.message


def test_the_disk_floor_refuses_a_pull(tmp_path: Path) -> None:
    client = docker(free=14 * GB)
    client.seed(TAGS.image_ref, remote=True, compressed=6 * GB)
    with pytest.raises(LaunchwrightError) as info:
        pull_image(client, TAGS, lock=tmp_path / "l")
    assert info.value.code == "gpu-image.pull.disk"
    assert info.value.context == {
        "ref": TAGS.image_ref,
        "need": 15 * GB,
        "free": 14 * GB,
        "compressed": 6 * GB,
    }
    assert ("pull", TAGS.image_ref) not in client.calls
    client.free = 15 * GB
    assert pull_image(client, TAGS, lock=tmp_path / "l").mode is PullMode.IMAGE


def test_below_the_floor_old_tags_go_first(tmp_path: Path) -> None:
    client = docker(free=1 * GB)
    old = f"{REPO}:img-aaaaaaaaaaaa-bbbbbbbbbbbb"
    client.seed(old)
    client.seed(TAGS.image_ref, remote=True, compressed=GB)
    original = client.remove

    def remove(ref: str) -> bool:
        client.free += 10 * GB
        return original(ref)

    client.remove = remove  # type: ignore[method-assign]
    result = pull_image(client, TAGS, lock=tmp_path / "l")
    assert result.mode is PullMode.IMAGE
    assert result.prune.removed == [old]


def test_a_held_lock_refuses_a_second_pull(tmp_path: Path) -> None:
    lock = tmp_path / "pull.lock"
    client = docker()
    client.seed(TAGS.image_ref, remote=True)
    with lock.open("a+b") as handle:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        with pytest.raises(LaunchwrightError) as info:
            pull_image(client, TAGS, lock=lock)
    assert info.value.code == "gpu-image.pull.busy"
    assert pull_image(client, TAGS, lock=lock).mode is PullMode.IMAGE


def test_file_lock_is_reentrant_after_release(tmp_path: Path) -> None:
    with (
        file_lock(tmp_path / "x.lock"),
        pytest.raises(LaunchwrightError),
        file_lock(tmp_path / "x.lock", busy="gpu-image.update.busy"),
    ):
        pass
    with file_lock(tmp_path / "x.lock"):
        pass


def test_prune_keeps_the_newest_of_each_kind_and_protected_tags() -> None:
    client = docker()
    refs = [f"{REPO}:img-{n:012x}-{n:012x}" for n in range(1, 5)]
    bases = [f"{REPO}:base-{n:012x}" for n in range(1, 4)]
    for ref in [*refs, *bases, f"{REPO}:current", f"{REPO}:latest"]:
        client.seed(ref)
    client.seed("registry.invalid/other:img-000000000001-000000000001")
    client.used.add(refs[1])
    result = prune(client, REPO, protect=[refs[0]], keep=1)
    assert result.removed == sorted([refs[2], bases[0], bases[1]])
    assert result.in_use == [refs[1]]
    assert result.kept == sorted([refs[0], refs[3], bases[2]])
    assert client.inspect(f"{REPO}:current") is not None
    assert client.inspect(f"{REPO}:latest") is not None
    assert client.inspect("registry.invalid/other:img-000000000001-000000000001") is not None
    with pytest.raises(LaunchwrightError):
        prune(client, REPO, keep=-1)


def test_floor_below_one_is_refused(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        pull_image(docker(), TAGS, lock=tmp_path / "l", floor=0.5)
    assert info.value.code == "gpu-image.pull.invalid"

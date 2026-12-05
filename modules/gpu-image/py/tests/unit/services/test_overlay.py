import dataclasses
import io
import json
import tarfile
from pathlib import Path

import pytest
from launchwright.gpu_image import (
    OverlayRef,
    ReleaseHost,
    UpdateStatus,
    code_tree,
    pack_overlay,
    read_pointer,
    storage_fetch,
)
from launchwright.kernel import LaunchwrightError
from launchwright.storage import FakeStorageDriver

from ...support.overlay import C1, C2, B, Hooks, overlay_ref


def test_pack_is_deterministic_and_holds_the_tree(project: Path) -> None:
    entries = code_tree(project, ["src"])
    first = pack_overlay(project, entries, target="gpu", base=B, code=C1, release="7-abcdef0")
    second = pack_overlay(project, entries, target="gpu", base=B, code=C1, release="7-abcdef0")
    assert first.data == second.data
    assert first.files == 3
    with tarfile.open(fileobj=io.BytesIO(first.data), mode="r:gz") as archive:
        names = archive.getnames()
        manifest = json.loads(archive.extractfile("lw-overlay.json").read())  # type: ignore[union-attr]
        members = archive.getmembers()
    assert names == [
        "lw-overlay.json",
        "src/app/__init__.py",
        "src/app/data.json",
        "src/app/host.py",
    ]
    assert manifest == {
        "version": 1,
        "target": "gpu",
        "base": B,
        "code": C1,
        "release": "7-abcdef0",
        "bytecode": False,
        "cache_tag": None,
        "files": 3,
    }
    assert {(m.mtime, m.uid, m.gid) for m in members} == {(0, 0, 0)}


def test_publish_puts_the_tarball_then_the_pointer(project: Path) -> None:
    ref, driver = overlay_ref(project, C1)
    assert ref.key == f"gpu-overlays/gpu/{B}/{C1}.tar.gz"
    stored = driver.get(ref.key)
    assert stored is not None
    assert len(stored) == ref.size
    assert read_pointer(driver, "gpu-overlays", "gpu", B) == ref
    assert read_pointer(driver, "gpu-overlays", "gpu", "ffffffffffff") is None
    assert list(driver.objects) == [ref.key, f"gpu-overlays/gpu/{B}/target.json"]


def test_a_bad_pointer_is_refused() -> None:
    for body in (b"{", b'{"version": 9}', b'{"version": 1, "target": "gpu"}'):
        with pytest.raises(LaunchwrightError) as info:
            OverlayRef.from_json(body)
        assert info.value.code == "gpu-image.overlay.pointer"


def test_update_installs_swaps_restarts_and_confirms(project: Path, tmp_path: Path) -> None:
    ref, driver = overlay_ref(project, C1)
    host = ReleaseHost(tmp_path / "lw", target="gpu", base=B)
    hooks = Hooks()
    result = host.update(ref, storage_fetch(driver), restart=hooks.restart, health=hooks.health)
    assert result.status is UpdateStatus.CONFIRMED
    assert result.code == C1
    assert hooks.restarts == 1
    assert hooks.checked == [host.release(C1)]
    assert (tmp_path / "lw" / "current").readlink() == Path(f"releases/{C1}")
    assert (
        (tmp_path / "lw" / "current" / "src" / "app" / "host.py").read_text().startswith("def main")
    )
    assert host.read_state().pending is None
    again = host.update(ref, storage_fetch(driver), restart=hooks.restart, health=hooks.health)
    assert again.status is UpdateStatus.UNCHANGED
    assert hooks.restarts == 1


def test_a_failed_health_check_rolls_back(project: Path, tmp_path: Path) -> None:
    host = ReleaseHost(tmp_path / "lw", target="gpu", base=B)
    first, driver = overlay_ref(project, C1)
    host.update(first, storage_fetch(driver), restart=Hooks().restart, health=Hooks().health)
    (project / "src" / "app" / "host.py").write_text("raise SystemExit(3)\n")
    second, _ = overlay_ref(project, C2, storage=driver)
    hooks = Hooks(healthy=False)
    result = host.update(second, storage_fetch(driver), restart=hooks.restart, health=hooks.health)
    assert result.status is UpdateStatus.ROLLED_BACK
    assert (result.code, result.previous, result.reason) == (C1, C2, "unhealthy")
    assert hooks.restarts == 2
    assert host.current() == C1
    assert host.previous() is None
    state = host.read_state()
    assert state.failures == {C2: 1}
    assert state.failed == C2
    host.update(second, storage_fetch(driver), restart=hooks.restart, health=hooks.health)
    with pytest.raises(LaunchwrightError) as info:
        host.update(second, storage_fetch(driver), restart=hooks.restart, health=hooks.health)
    assert info.value.code == "gpu-image.overlay.refused"


def test_a_late_health_check_rolls_back(project: Path, tmp_path: Path) -> None:
    now = [1000.0]
    host = ReleaseHost(
        tmp_path / "lw", target="gpu", base=B, health_seconds=60, clock=lambda: now[0]
    )
    ref, driver = overlay_ref(project, C1)
    host.install(ref, storage_fetch(driver)(ref))
    host.switch(C1)
    now[0] += 61
    hooks = Hooks()
    result = host.settle(hooks.health, restart=hooks.restart)
    assert result.status is UpdateStatus.ROLLED_BACK
    assert result.reason == "late"
    assert hooks.checked == []
    assert host.current() is None
    assert host.settle(hooks.health, restart=hooks.restart).status is UpdateStatus.STEADY


def test_a_new_process_settles_a_pending_check(project: Path, tmp_path: Path) -> None:
    ref, driver = overlay_ref(project, C1)
    host = ReleaseHost(tmp_path / "lw", target="gpu", base=B)

    class Exec(Exception):
        pass

    def reexec() -> None:
        raise Exec

    with pytest.raises(Exec):
        host.update(ref, storage_fetch(driver), restart=reexec, health=Hooks().health)
    assert host.read_state().pending is not None
    fresh = ReleaseHost(tmp_path / "lw", target="gpu", base=B)
    assert fresh.settle(Hooks().health, restart=reexec).status is UpdateStatus.CONFIRMED


def test_bytes_that_differ_install_nothing(project: Path, tmp_path: Path) -> None:
    ref, driver = overlay_ref(project, C1)
    host = ReleaseHost(tmp_path / "lw", target="gpu", base=B)
    data = storage_fetch(driver)(ref)
    with pytest.raises(LaunchwrightError) as info:
        host.install(ref, data[:-1] + bytes([data[-1] ^ 1]))
    assert info.value.code == "gpu-image.overlay.digest"
    assert not host.releases.exists()
    with pytest.raises(LaunchwrightError) as info:
        host.install(dataclasses.replace(ref, base="ffffffffffff"), data)
    assert info.value.code == "gpu-image.overlay.base"


def test_a_manifest_that_differs_is_refused(project: Path, tmp_path: Path) -> None:
    overlay = pack_overlay(project, code_tree(project, ["src"]), target="gpu", base=B, code=C1)
    ref = OverlayRef("gpu", B, C2, "k/x.tar.gz", overlay.sha256, overlay.size)
    host = ReleaseHost(tmp_path / "lw", target="gpu", base=B)
    with pytest.raises(LaunchwrightError) as info:
        host.install(ref, overlay.data)
    assert info.value.code == "gpu-image.overlay.archive"
    assert list(host.releases.iterdir()) == []


def test_a_missing_overlay_raises(tmp_path: Path) -> None:
    ref = OverlayRef("gpu", B, C1, "gpu-overlays/x.tar.gz", "0" * 64, 1)
    with pytest.raises(LaunchwrightError) as info:
        storage_fetch(FakeStorageDriver())(ref)
    assert info.value.code == "gpu-image.overlay.missing"


def test_old_releases_are_pruned(project: Path, tmp_path: Path) -> None:
    host = ReleaseHost(tmp_path / "lw", target="gpu", base=B)
    driver = FakeStorageDriver()
    for index, code in enumerate(("c00000000001", "c00000000002", "c00000000003")):
        (project / "src" / "app" / "host.py").write_text(f"VALUE = {index}\n")
        ref, _ = overlay_ref(project, code, storage=driver)
        host.update(ref, storage_fetch(driver), restart=Hooks().restart, health=Hooks().health)
    assert sorted(path.name for path in host.releases.iterdir()) == ["c00000000002", "c00000000003"]
    assert (host.current(), host.previous()) == ("c00000000003", "c00000000002")

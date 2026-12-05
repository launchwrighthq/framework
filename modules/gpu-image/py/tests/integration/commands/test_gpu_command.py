"""The lw-gpu command with real restart and health scripts, run through sh."""

from pathlib import Path

import pytest
from launchwright.gpu_image import (
    GpuImages,
    ImageIdentity,
    ReleaseHost,
    command_health,
    command_restart,
)

from ...support.command import config, run, script


def test_update_publishes_then_a_host_applies_and_rolls_back(
    project: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The release host reads a clock that stands still, so a check is never late. The health
    # result alone then decides the rollback reason, also on a loaded machine.
    host_of = GpuImages.host

    def still_host(
        images: GpuImages, identity: ImageIdentity, root: str | Path | None = None
    ) -> ReleaseHost:
        release_host = host_of(images, identity, root)
        release_host.clock = lambda: 0.0
        return release_host

    monkeypatch.setattr(GpuImages, "host", still_host)
    store = tmp_path / "store"
    cfg = config(project, store)
    code, out = run("--config", str(cfg), "--root", str(project), "update", "gpu-trusted")
    assert code == 0, out
    published = out.split()
    assert published[0] == "published"
    base, code_hash = published[2].split("/")

    host = tmp_path / "host"
    host.mkdir()
    (host / "image.json").write_text(f'{{"base": "{base}", "target": "gpu-trusted"}}')
    marker = tmp_path / "restarted"
    restart = script(tmp_path, "restart", f'echo x >> "{marker}"')
    healthy = script(tmp_path, "healthy", "test -f src/app/host.py")
    code, out = run(
        "--config",
        str(cfg),
        "update",
        "--host",
        "--host-root",
        str(host),
        "--restart",
        restart,
        "--health",
        healthy,
    )
    assert code == 0, out
    assert out == f"confirmed {code_hash}\n"
    assert marker.read_text() == "x\n"

    (project / "src" / "app" / "host.py").write_text("VALUE = 2\n")
    code, out = run("--config", str(cfg), "--root", str(project), "update", "gpu-trusted")
    assert code == 0
    new_code = out.split()[2].split("/")[1]
    sick = script(tmp_path, "sick", "exit 1")
    cfg2 = config(project, store, "[gpu-image.host]\nhealthSeconds = 0.01\n")
    code, out = run(
        "--config",
        str(cfg2),
        "update",
        "--host",
        "--host-root",
        str(host),
        "--restart",
        restart,
        "--health",
        sick,
    )
    assert code == 1
    assert out == f"rolled back from {new_code} to {code_hash}: unhealthy\n"
    assert marker.read_text() == "x\nx\nx\n"
    assert (host / "current").readlink() == Path(f"releases/{code_hash}")


def test_health_polls_until_the_deadline(tmp_path: Path) -> None:
    now = [0.0]
    slept: list[float] = []

    def sleep(seconds: float) -> None:
        slept.append(seconds)
        now[0] += seconds

    counter = tmp_path / "count"
    probe = script(tmp_path, "probe", f'echo x >> "{counter}"; test $(wc -l < "{counter}") -ge 3')
    health = command_health(probe, 10, interval=2, clock=lambda: now[0], sleep=sleep)
    assert health(tmp_path) is True
    assert slept == [2, 2]
    counter.unlink()
    never = command_health(
        script(tmp_path, "never", "exit 1"), 5, interval=2, clock=lambda: now[0], sleep=sleep
    )
    assert never(tmp_path) is False
    restart, ok = command_restart(script(tmp_path, "fail", "exit 4"))
    restart()
    assert ok() is False
    assert command_health(None, 5, restarted=ok)(tmp_path) is False
    assert command_health(None, 5)(tmp_path) is True


def test_restart_kills_a_stuck_command_at_its_timeout(tmp_path: Path) -> None:
    restart, ok = command_restart(script(tmp_path, "stuck", "while true; do :; done"), timeout=0.2)
    restart()
    assert ok() is False

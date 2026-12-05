"""A bytecode overlay runs in a new Python process without sources."""

import dataclasses
import subprocess
import sys
from pathlib import Path

import pytest
from launchwright.gpu_image import (
    ReleaseHost,
    storage_fetch,
)
from launchwright.kernel import LaunchwrightError

from ...support.overlay import C1, B, Hooks, overlay_ref


def test_a_bytecode_overlay_runs_without_sources(project: Path, tmp_path: Path) -> None:
    ref, driver = overlay_ref(project, C1, bytecode=True)
    assert ref.bytecode
    assert ref.cache_tag == sys.implementation.cache_tag
    host = ReleaseHost(tmp_path / "lw", target="gpu", base=B)
    host.update(ref, storage_fetch(driver), restart=Hooks().restart, health=Hooks().health)
    release = host.release(C1)
    assert not list(release.rglob("*.py"))
    assert (release / "src" / "app" / "host.pyc").is_file()
    done = subprocess.run(
        [
            sys.executable,
            "-I",
            "-c",
            "import sys; sys.path.insert(0, sys.argv[1]); import app.host as h; print(h.main())",
            str(tmp_path / "lw" / "current" / "src"),
        ],
        capture_output=True,
        check=False,
    )
    assert done.stdout == b"0\n", done.stderr
    with pytest.raises(LaunchwrightError) as info:
        ReleaseHost(tmp_path / "other", target="gpu", base=B).install(
            dataclasses.replace(ref, cache_tag="cpython-399"), storage_fetch(driver)(ref)
        )
    assert info.value.code == "gpu-image.overlay.python"

"""The ``image.json`` line of the image stage, run by ``sh``, gives what ``running_code`` reads."""

import os
import subprocess
from pathlib import Path

from launchwright.gpu_image import RunningCode, load_recipes, render_dockerfile, running_code

B = "0123456789ab"
C = "ba9876543210"
RELEASE = "1842-a1b2c3d"


def image_json_command(project: Path, out: Path) -> str:
    text = render_dockerfile(load_recipes(project), "gpu", ["src"], base_hash=B, code_hash=C)
    stage = text.split("FROM deps AS image\n", 1)[1].splitlines()
    [line] = [item for item in stage if item.startswith("RUN printf")]
    return line.removeprefix("RUN ").replace("/opt/lw/image.json", str(out))


def run_line(command: str, release: str) -> None:
    env = {**os.environ, "LW_RELEASE": release}
    subprocess.run(["sh", "-c", command], env=env, check=True)


def test_writes_the_build_arg_release_that_the_reader_reads(project: Path, tmp_path: Path) -> None:
    root = tmp_path / "lw"
    (root / "releases" / C).mkdir(parents=True)
    (root / "current").symlink_to(f"releases/{C}")
    run_line(image_json_command(project, root / "image.json"), RELEASE)
    assert running_code(root) == RunningCode("gpu", B, C, RELEASE)


def test_writes_dev_for_the_default_of_the_build_arg(project: Path, tmp_path: Path) -> None:
    root = tmp_path / "lw"
    root.mkdir()
    run_line(image_json_command(project, root / "image.json"), "dev")
    assert running_code(root) == RunningCode("gpu", B, C, "dev")

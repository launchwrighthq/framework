"""The family shell of a rendered Dockerfile, run by ``sh`` against a local git repository."""

import subprocess
from pathlib import Path

import pytest
from launchwright.gpu_image import load_recipes, render_dockerfile

from ...support.project import write_script_family

TORCH_LINES = "torch==2.11.0\ntorchvision>=0.26\nTorchaudio ; python_version > '3'\n"


@pytest.fixture
def family_sh(project: Path, tmp_path: Path) -> Path:
    recipes = load_recipes(write_script_family(project))
    text = render_dockerfile(recipes, "media", ["src"], base_hash="0" * 12, code_hash="1" * 12)
    body = text.split("COPY <<'LW_FAMILY' /build/lw/family.sh\n", 1)[1].split("\nLW_FAMILY", 1)[0]
    (tmp_path / "family.sh").write_text(body + "\n", encoding="utf-8")
    runner = tmp_path / "run.sh"
    runner.write_text(f'. "{tmp_path / "family.sh"}"\n"$@"\n', encoding="utf-8")
    return runner


def shell(runner: Path, *argv: str) -> subprocess.CompletedProcess[str]:
    """Run one function of the family shell with its arguments."""
    return subprocess.run(["sh", str(runner), *argv], capture_output=True, text=True, check=False)


def git(repo: Path, *args: str) -> str:
    done = subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, text=True, check=True
    )
    return done.stdout.strip()


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    folder = tmp_path / "upstream"
    folder.mkdir()
    git(folder, "init", "-q")
    (folder / "nodes.py").write_text("NODES = 1\n", encoding="utf-8")
    git(folder, "add", "nodes.py")
    identity = ("-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false")
    git(folder, *identity, "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "one")
    return folder


def test_lw_pin_checks_out_one_commit_without_history(
    family_sh: Path, repo: Path, tmp_path: Path
) -> None:
    commit = git(repo, "rev-parse", "HEAD")
    dest = tmp_path / "pinned"
    done = shell(family_sh, "lw_pin", f"file://{repo}", commit, str(dest))
    assert done.returncode == 0, done.stderr
    assert (dest / "nodes.py").read_text(encoding="utf-8") == "NODES = 1\n"
    assert not (dest / ".git").exists()


@pytest.mark.parametrize("ref", ["main", "v1.0", "abc123"])
def test_lw_pin_refuses_a_branch_a_tag_or_a_short_commit(
    family_sh: Path, repo: Path, tmp_path: Path, ref: str
) -> None:
    dest = tmp_path / "pinned"
    done = shell(family_sh, "lw_pin", f"file://{repo}", ref, str(dest))
    assert done.returncode == 2
    assert f"lw_pin: '{ref}' is not a 40-hex commit" in done.stderr
    assert not dest.exists()


def test_lw_no_torch_drops_the_torch_lines(family_sh: Path, tmp_path: Path) -> None:
    requirements = tmp_path / "requirements.txt"
    requirements.write_text(TORCH_LINES + "torchsde==0.2.6\nnumpy==2.2.0\n", encoding="utf-8")
    done = shell(family_sh, "lw_no_torch", str(requirements))
    assert done.returncode == 0, done.stderr
    assert requirements.read_text(encoding="utf-8") == "torchsde==0.2.6\nnumpy==2.2.0\n"

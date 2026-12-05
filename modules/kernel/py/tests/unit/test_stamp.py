from datetime import UTC, datetime
from pathlib import Path

import pytest
from launchwright.kernel import (
    DEV_RELEASE,
    LaunchwrightError,
    Stamp,
    checkout_commit,
    dev_stamp,
    parse_version,
    project_root,
    project_stamp,
    read_version_file,
)
from pydantic import ValidationError

SHA_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"
SHA_B = "b2c3d4e5f60718293a4b5c6d7e8f9012345678a1"
NOW = datetime(2026, 11, 20, 10, 31, 7, tzinfo=UTC)
VARS = {
    "LW_VERSION": "1.4.0",
    "LW_RELEASE": "1842-a1b2c3d",
    "LW_COMMIT": SHA_A,
    "LW_BUILT_AT": "2026-11-20T10:31:07Z",
}


def put(root: Path, name: str, text: str) -> None:
    (root / name).parent.mkdir(parents=True, exist_ok=True)
    (root / name).write_text(text)


def test_accepts_the_ts_section_with_built_at_in_camel_case() -> None:
    stamp = Stamp.model_validate(
        {"version": "1.4.0", "release": "dev", "builtAt": "2026-11-20T10:31:07Z"}
    )
    assert stamp.commit is None
    assert stamp.section() == {
        "version": "1.4.0",
        "release": "dev",
        "commit": None,
        "builtAt": "2026-11-20T10:31:07Z",
    }


@pytest.mark.parametrize(
    "patch",
    [
        {"version": "1.4.0+7"},
        {"release": "latest"},
        {"release": "0-a1b2c3d"},
        {"commit": "a1b2c3d"},
        {"built_at": "yesterday"},
    ],
)
def test_refuses_a_bad_stamp_field(patch: dict[str, str]) -> None:
    raw = {
        "version": "1.4.0",
        "release": "1842-a1b2c3d",
        "commit": SHA_A,
        "built_at": "2026-11-20T10:31:07Z",
    }
    with pytest.raises(ValidationError):
        Stamp.model_validate({**raw, **patch})


def test_dev_stamp_has_version_zero_and_release_dev() -> None:
    assert dev_stamp(NOW).section() == {
        "version": "0.0.0",
        "release": DEV_RELEASE,
        "commit": None,
        "builtAt": NOW.isoformat(),
    }


def test_parse_version_reads_one_line_and_refuses_two() -> None:
    assert parse_version("1.4.0\n") == "1.4.0"
    assert parse_version("2.0.0-rc.1\r\n") == "2.0.0-rc.1"
    with pytest.raises(LaunchwrightError) as info:
        parse_version("1.4.0\n1.5.0\n")
    assert (info.value.code, info.value.context["problem"]) == ("release.version.file", "lines")
    with pytest.raises(LaunchwrightError) as info:
        parse_version("v1.4.0\n")
    assert info.value.context["problem"] == "semver"


def test_read_version_file_names_a_missing_file(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        read_version_file(tmp_path)
    assert (info.value.code, info.value.context["problem"]) == ("release.version.file", "missing")
    put(tmp_path, "VERSION", "0.3.0\n")
    assert read_version_file(tmp_path) == "0.3.0"


def test_checkout_commit_reads_loose_packed_and_detached_heads(tmp_path: Path) -> None:
    put(tmp_path, ".git/HEAD", "ref: refs/heads/main\n")
    assert checkout_commit(tmp_path) is None
    put(tmp_path, ".git/packed-refs", f"# pack-refs\n{SHA_A} refs/heads/main\n")
    assert checkout_commit(tmp_path / "apps") == SHA_A
    put(tmp_path, ".git/refs/heads/main", f"{SHA_B}\n")
    assert checkout_commit(tmp_path) == SHA_B
    put(tmp_path, ".git/HEAD", f"{SHA_A}\n")
    assert checkout_commit(tmp_path) == SHA_A


def test_checkout_commit_follows_a_worktree_gitdir(tmp_path: Path) -> None:
    main, tree = tmp_path / "main", tmp_path / "tree"
    put(main, ".git/refs/heads/feat", f"{SHA_B}\n")
    put(main, ".git/worktrees/feat/HEAD", "ref: refs/heads/feat\n")
    put(main, ".git/worktrees/feat/commondir", "../..\n")
    put(tree, ".git", f"gitdir: {main / '.git/worktrees/feat'}\n")
    assert checkout_commit(tree) == SHA_B


def test_project_root_finds_the_config_folder(tmp_path: Path) -> None:
    put(tmp_path, "launchwright.config.ts", "export default {};\n")
    (tmp_path / "apps/ai").mkdir(parents=True)
    assert project_root(tmp_path / "apps/ai") == tmp_path
    assert project_root(tmp_path.parent) == tmp_path.parent


def test_project_stamp_takes_the_four_build_variables(tmp_path: Path) -> None:
    put(tmp_path, "VERSION", "9.9.9\n")
    assert project_stamp(tmp_path, VARS, NOW).section() == {
        "version": "1.4.0",
        "release": "1842-a1b2c3d",
        "commit": SHA_A,
        "builtAt": "2026-11-20T10:31:07Z",
    }


def test_project_stamp_falls_back_to_version_dev_and_the_checkout(tmp_path: Path) -> None:
    put(tmp_path, "VERSION", "0.3.0\n")
    put(tmp_path, ".git/HEAD", f"{SHA_B}\n")
    stamp = project_stamp(tmp_path, {"LW_VERSION": ""}, NOW)
    assert stamp.section() == {
        "version": "0.3.0",
        "release": "dev",
        "commit": SHA_B,
        "builtAt": NOW.isoformat(),
    }


def test_project_stamp_gives_zero_version_without_a_version_file(tmp_path: Path) -> None:
    stamp = project_stamp(tmp_path, {"LW_RELEASE": "7-abcdef0"}, NOW)
    assert (stamp.version, stamp.release) == ("0.0.0", "7-abcdef0")


def test_project_stamp_names_a_bad_variable(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        project_stamp(tmp_path, {**VARS, "LW_RELEASE": "latest"}, NOW)
    assert info.value.code == "kernel.stamp.invalid"
    assert info.value.context == {"field": "release", "variable": "LW_RELEASE"}
    assert info.value.message.startswith("LW_RELEASE must be dev")

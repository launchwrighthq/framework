import hashlib
import os
import shutil
from pathlib import Path

import pytest
from launchwright.gpu_image import (
    base_manifest,
    code_manifest,
    code_tree,
    image_tags,
    load_recipes,
)
from launchwright.gpu_image.services.scripts import render_builder
from launchwright.gpu_image.services.tags import BASE_TAG, IMAGE_TAG
from launchwright.kernel import LaunchwrightError
from launchwright.weights import load_lock

from ...support.project import TRUSTED_REPO, UNTRUSTED_REPO

REPO = "registry.invalid/acme/app"
PINNED_BASE = "f698b7ef30d5"
PINNED_CODE = "c85bb595e90f"
BUILD_SCRIPT = "gpu/builders/flash-attn.sh"


def tags(project: Path, target: str = "gpu"):  # type: ignore[no-untyped-def]
    return image_tags(load_recipes(project), target, ["src"], REPO)


def test_tags_have_the_two_forms(project: Path) -> None:
    found = tags(project)
    assert BASE_TAG.match(found.base_tag)
    assert IMAGE_TAG.match(found.image_tag)
    assert found.image_tag == f"img-{found.base}-{found.code}"
    assert found.repository == f"{REPO}-gpu"
    assert found.base_ref == f"{REPO}-gpu:base-{found.base}"
    assert tags(project, "gpu-trusted").repository == "registry.invalid/acme/trusted"


def test_tags_are_deterministic_across_copies_and_times(project: Path, tmp_path: Path) -> None:
    first = tags(project)
    copy = tmp_path / "copy"
    shutil.copytree(project, copy)
    for path in copy.rglob("*"):
        os.utime(path, (1, 1), follow_symlinks=False)
    second = tags(copy)
    assert (second.base, second.code) == (first.base, first.code)
    assert tags(project) == first


def test_the_fixture_tree_gives_pinned_hashes(project: Path) -> None:
    # A change of these values is a change of every tag: bump TAG_VERSION on purpose.
    found = tags(project)
    assert (found.base, found.code) == (PINNED_BASE, PINNED_CODE)
    lines = code_manifest(code_tree(project, ["src"]))
    assert lines[0] == "code 1"
    assert lines[1] == (
        "file e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 - "
        "src/app/__init__.py"
    )
    assert [line.rsplit(" ", 1)[1] for line in lines[1:]] == [
        "src/app/__init__.py",
        "src/app/data.json",
        "src/app/host.py",
    ]


def test_a_code_edit_moves_only_the_code_half(project: Path) -> None:
    before = tags(project)
    (project / "src" / "app" / "host.py").write_text("def main() -> int:\n    return 1\n")
    after = tags(project)
    assert after.base == before.base
    assert after.code != before.code


def test_cache_files_do_not_move_the_code_half(project: Path) -> None:
    before = tags(project)
    cache = project / "src" / "app" / "__pycache__"
    cache.mkdir()
    (cache / "host.cpython-312.pyc").write_bytes(b"x")
    (project / "src" / "app" / "old.pyc").write_bytes(b"x")
    assert tags(project).code == before.code


def test_the_executable_bit_moves_the_code_half(project: Path) -> None:
    before = tags(project)
    script = project / "src" / "app" / "host.py"
    script.chmod(0o755)
    assert tags(project).code != before.code


def test_a_lock_edit_moves_only_the_base_half(project: Path) -> None:
    before = tags(project)
    (project / "gpu" / "families" / "speech.txt").write_text("faster-whisper==1.2.2\n")
    after = tags(project)
    assert after.code == before.code
    assert after.base != before.base


def test_a_recipe_edit_moves_only_the_base_half(project: Path) -> None:
    before = tags(project)
    images = project / "gpu" / "images.toml"
    images.write_text(images.read_text().replace('apt = ["ffmpeg"]', 'apt = ["ffmpeg", "git"]'))
    after = tags(project)
    assert after.code == before.code
    assert after.base != before.base
    # A comment is not content.
    images.write_text("# a comment\n" + images.read_text())
    assert tags(project).base == after.base


def test_a_family_of_another_target_does_not_move_the_base_half(project: Path) -> None:
    before = tags(project, "gpu-trusted")
    (project / "gpu" / "families" / "vision.txt").write_text("vllm==0.25.0\n")
    assert tags(project, "gpu-trusted").base == before.base


def test_base_manifest_names_the_locks(project: Path) -> None:
    lines = base_manifest(load_recipes(project), "gpu")
    assert lines[0] == "tag 1"
    assert lines[1] == "target gpu"
    assert lines[2].startswith("deps ")
    assert [line.rsplit(" ", 1)[1] for line in lines[3:]] == [
        "gpu/families/speech.txt",
        "gpu/families/vision.txt",
    ]


def test_an_env_file_in_the_code_is_refused(project: Path) -> None:
    (project / "src" / "app" / ".env.local").write_text("X=1\n")
    with pytest.raises(LaunchwrightError) as info:
        tags(project)
    assert info.value.code == "gpu-image.code.env_file"


def test_symlinks_count_and_may_not_leave_the_project(project: Path) -> None:
    before = tags(project)
    (project / "src" / "app" / "link.py").symlink_to("host.py")
    assert tags(project).code != before.code
    (project / "src" / "app" / "out").symlink_to("/etc")
    with pytest.raises(LaunchwrightError) as info:
        tags(project)
    assert info.value.code == "gpu-image.code.link"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_base_manifest_names_scripts_files_and_builders(script_project: Path) -> None:
    recipes = load_recipes(script_project)
    lines = base_manifest(recipes, "media")
    builder = "\n".join(render_builder(recipes.builders["flash-attn"]))
    assert lines[3:] == [
        f"script {sha256(script_project / 'gpu/families/comfyui.sh')} gpu/families/comfyui.sh",
        f"file {sha256(script_project / 'config/gpu/nodes.txt')} - config/gpu/nodes.txt",
        f"lock {sha256(script_project / 'gpu/families/speech.txt')} gpu/families/speech.txt",
        f"builder {hashlib.sha256(builder.encode('utf-8')).hexdigest()} flash-attn",
        f"script {sha256(script_project / BUILD_SCRIPT)} {BUILD_SCRIPT}",
        f"file {sha256(script_project / 'config/gpu/torch.txt')} - config/gpu/torch.txt",
    ]


@pytest.mark.parametrize(
    "edited",
    ["gpu/families/comfyui.sh", "config/gpu/nodes.txt", BUILD_SCRIPT, "config/gpu/torch.txt"],
)
def test_a_script_or_file_edit_moves_only_the_base_half(script_project: Path, edited: str) -> None:
    before = tags(script_project, "media")
    path = script_project / edited
    path.write_text(path.read_text() + "# pinned again\n")
    after = tags(script_project, "media")
    assert after.code == before.code
    assert after.base != before.base


def test_a_builder_image_edit_moves_the_base_half(script_project: Path) -> None:
    before = tags(script_project, "media")
    recipe = script_project / "gpu" / "builders" / "flash-attn.toml"
    recipe.write_text(recipe.read_text().replace("ab" * 32, "cd" * 32))
    assert tags(script_project, "media").base != before.base


def test_script_recipes_keep_the_base_half_of_a_lock_only_target(script_project: Path) -> None:
    assert tags(script_project).base == PINNED_BASE


def test_a_missing_code_path_is_refused(project: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        image_tags(load_recipes(project), "gpu", ["lib"], REPO)
    assert info.value.code == "gpu-image.code.missing"
    with pytest.raises(LaunchwrightError) as info:
        image_tags(load_recipes(project), "gpu", ["../x"], REPO)
    assert info.value.code == "gpu-image.code.path"


def pool_tags(project: Path, variant: str | None = "untrusted"):  # type: ignore[no-untyped-def]
    lock = load_lock(project / "weights.lock")
    return image_tags(load_recipes(project), "pool", ["src"], REPO, weights=lock, variant=variant)


def test_a_meta_edit_of_the_weights_lock_keeps_the_base_half(pool_project: Path) -> None:
    before = pool_tags(pool_project)
    lock = pool_project / "weights.lock"
    edited = lock.read_text().replace('role = "transcribe"', 'role = "caption", gated = true')
    lock.write_text("# another comment\n" + edited)
    assert load_lock(lock).get("whisper").meta["role"] == "caption"
    assert pool_tags(pool_project) == before


def test_a_file_digest_edit_of_the_weights_lock_moves_only_the_base_half(
    pool_project: Path,
) -> None:
    before = pool_tags(pool_project)
    lock = pool_project / "weights.lock"
    lock.write_text(lock.read_text().replace("ab" * 32, "cd" * 32))
    after = pool_tags(pool_project)
    assert after.base != before.base
    assert after.code == before.code


def test_base_manifest_ends_with_the_weights_line_of_a_target_that_bakes_the_lock(
    pool_project: Path,
) -> None:
    recipes = load_recipes(pool_project)
    lock = load_lock(pool_project / "weights.lock")
    digest_of_set = lock.get("whisper").digest
    text = f"weights 1\nset {digest_of_set} whisper\n"
    expected = f"weights {hashlib.sha256(text.encode()).hexdigest()}"
    assert base_manifest(recipes, "pool", lock)[-1] == expected
    assert not [line for line in base_manifest(recipes, "gpu", lock) if line.startswith("weights")]
    with pytest.raises(LaunchwrightError) as info:
        base_manifest(recipes, "pool")
    assert info.value.code == "gpu-image.target.weights"


def test_the_pool_recipes_keep_the_base_half_of_a_target_without_the_new_keys(
    pool_project: Path,
) -> None:
    assert tags(pool_project).base == PINNED_BASE
    assert tags(pool_project, "gpu-trusted").repository == "registry.invalid/acme/trusted"


def test_both_variants_have_one_base_half_and_their_own_repository(pool_project: Path) -> None:
    trusted = pool_tags(pool_project, "trusted")
    untrusted = pool_tags(pool_project, "untrusted")
    assert (trusted.base, trusted.code) == (untrusted.base, untrusted.code)
    assert (trusted.variant, trusted.repository) == ("trusted", TRUSTED_REPO)
    assert (untrusted.variant, untrusted.repository) == ("untrusted", UNTRUSTED_REPO)
    assert untrusted.image_ref == f"{UNTRUSTED_REPO}:img-{untrusted.base}-{untrusted.code}"
    assert tags(pool_project).variant is None


def test_refuses_tags_when_the_variant_does_not_fit_the_target(pool_project: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        pool_tags(pool_project, None)
    assert info.value.code == "gpu-image.target.variant"
    assert info.value.context == {
        "target": "pool",
        "variant": None,
        "known": ["trusted", "untrusted"],
    }
    assert "trusted, untrusted" in info.value.message
    with pytest.raises(LaunchwrightError) as info:
        image_tags(load_recipes(pool_project), "gpu", ["src"], REPO, variant="trusted")
    assert info.value.code == "gpu-image.target.variant"
    assert info.value.context["known"] == []

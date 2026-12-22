"""The fleet plan with the repository, the base and the code of the image recipes."""

from __future__ import annotations

from pathlib import Path

from launchwright.gpu.placement import FleetPlan, PoolVariant, parse_plan, plan_with_images
from launchwright.gpu_image import FakeDockerClient, GpuImages, GpuImageSettings

REPOSITORY = "registry.invalid/acme/app"
TRUSTED = "registry.invalid/acme/gpu-pool"
UNTRUSTED = "registry.invalid/acme/gpu-pool-rented"
IMAGES = f"""
[target.speech]
base = "cu128"
families = ["speech"]

[target.gpu-pool]
base = "cu128"
families = ["speech"]

[target.gpu-pool.variants]
trusted = "{TRUSTED}"
untrusted = "{UNTRUSTED}"
"""


def images(root: Path) -> GpuImages:
    families = root / "gpu" / "families"
    families.mkdir(parents=True)
    (families / "speech.toml").write_text(
        'lock = "speech.txt"\ncheck = "import faster_whisper"\n', encoding="utf-8"
    )
    (families / "speech.txt").write_text("faster-whisper==1.2.1\n", encoding="utf-8")
    (root / "gpu" / "images.toml").write_text(IMAGES, encoding="utf-8")
    package = root / "src" / "app"
    package.mkdir(parents=True)
    (package / "host.py").write_text("def main() -> int:\n    return 0\n", encoding="utf-8")
    settings = GpuImageSettings.model_validate({"repository": REPOSITORY, "root": str(root)})
    return GpuImages(settings, FakeDockerClient())


def plan(*pools: str) -> FleetPlan:
    shape = {"vram-gb": 80, "max-price-minor": 250, "image": "registry.invalid/acme/shape"}
    pool = {"shape": "a100", "services": ["speech.transcribe"], "base": "0" * 12}
    return parse_plan({"shapes": {"a100": shape}, "pools": dict.fromkeys(pools, pool)})


def test_a_pool_takes_the_repository_and_the_halves_of_the_target_of_its_name(
    tmp_path: Path,
) -> None:
    gpu = images(tmp_path)
    tags = gpu.tags("speech")
    pool = plan_with_images(plan("speech"), gpu).pools["speech"]
    assert (pool.image, pool.base, pool.code) == (f"{REPOSITORY}-speech", tags.base, tags.code)
    assert pool.untrusted is None


def test_a_pool_of_a_target_with_variants_names_both_repositories_and_one_pair_of_halves(
    tmp_path: Path,
) -> None:
    gpu = images(tmp_path)
    tags = gpu.tags("gpu-pool", variant="trusted")
    assert gpu.tags("gpu-pool", variant="untrusted").base == tags.base
    pool = plan_with_images(plan("gpu-pool"), gpu).pools["gpu-pool"]
    assert (pool.image, pool.base, pool.code) == (TRUSTED, tags.base, tags.code)
    assert pool.untrusted == PoolVariant(image=UNTRUSTED)
    rented = pool.variant("untrusted")
    assert (rented.image, rented.base, rented.code) == (UNTRUSTED, tags.base, tags.code)


def test_targets_maps_a_pool_to_a_target_of_another_name(tmp_path: Path) -> None:
    gpu = images(tmp_path)
    given = plan("chat", "speech")
    pools = plan_with_images(given, gpu, targets={"chat": "gpu-pool"}).pools
    assert pools["chat"].image == TRUSTED
    assert pools["speech"].image == f"{REPOSITORY}-speech"


def test_a_pool_with_no_target_stays_equal_and_the_given_plan_does_not_change(
    tmp_path: Path,
) -> None:
    given = plan("speech", "other")
    before = given.model_copy(deep=True)
    built = plan_with_images(given, images(tmp_path), targets={"other": "absent"})
    assert built.pools["other"] == given.pools["other"]
    assert built.pools["speech"] != given.pools["speech"]
    assert given == before


def test_a_pool_with_a_target_still_inherits_the_values_that_it_does_not_set(
    tmp_path: Path,
) -> None:
    built = plan_with_images(plan("speech"), images(tmp_path)).pools["speech"]
    assert built.model_fields_set.isdisjoint({"idle_seconds", "max", "geolocation"})

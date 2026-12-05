"""Registry digest resolve of a pool with a gpu-image base."""

from __future__ import annotations

import pytest
from launchwright.gpu.fleet import FakeGpuProvider
from launchwright.gpu.fleet.services.images import repository_of
from launchwright.gpu_image.testing import FakeRegistry
from launchwright.kernel import LaunchwrightError

from ....support.fleet import Clock, fleet, plan

REPOSITORY = "ghcr.io/example/gpu"
BASE = "0123456789ab"
CODE = "ba9876543210"
IMAGE_DIGEST = "sha256:" + "c" * 64
BASE_DIGEST = "sha256:" + "d" * 64


def pool(**changes: object) -> dict[str, object]:
    return {"image": REPOSITORY, "base": BASE, "code": CODE, **changes}


async def rented_image(registry: FakeRegistry, **changes: object) -> str:
    f = fleet(plan(pool=pool(**changes)), Clock())
    f.images = registry
    [host] = await f.rent("speech")
    driver = f.manager.driver("fake")
    assert isinstance(driver, FakeGpuProvider)
    assert host.machine_id is not None
    return driver.machines[host.machine_id].image


async def test_a_pool_rents_the_digest_of_its_code_image() -> None:
    registry = FakeRegistry(
        {
            (REPOSITORY, f"img-{BASE}-{CODE}"): IMAGE_DIGEST,
            (REPOSITORY, f"base-{BASE}"): BASE_DIGEST,
        }
    )
    assert await rented_image(registry) == f"{REPOSITORY}@{IMAGE_DIGEST}"
    assert registry.lookups == [(REPOSITORY, f"img-{BASE}-{CODE}")]


async def test_without_the_code_image_the_pool_rents_the_base_image() -> None:
    registry = FakeRegistry({(REPOSITORY, f"base-{BASE}"): BASE_DIGEST})
    assert await rented_image(registry, image=f"{REPOSITORY}:latest") == (
        f"{REPOSITORY}@{BASE_DIGEST}"
    )


async def test_a_pinned_digest_or_a_pool_without_a_base_is_not_looked_up() -> None:
    registry = FakeRegistry()
    pinned = f"{REPOSITORY}@{IMAGE_DIGEST}"
    assert await rented_image(registry, image=pinned) == pinned
    assert await rented_image(registry, base=None, code=None) == REPOSITORY
    assert registry.lookups == []


async def test_no_image_of_the_base_refuses_the_rent() -> None:
    with pytest.raises(LaunchwrightError) as info:
        await rented_image(FakeRegistry())
    assert info.value.code == "gpu.fleet.image_unresolved"
    assert info.value.context["base"] == BASE


def test_repository_of_keeps_a_registry_port() -> None:
    assert repository_of("localhost:5000/app:1") == "localhost:5000/app"
    assert repository_of("ghcr.io/acme/app") == "ghcr.io/acme/app"

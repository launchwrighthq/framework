from pathlib import Path
from typing import Any

import pytest
from launchwright.gpu_image import (
    DockerClient,
    DockerManager,
    FakeDockerClient,
    GpuImageProvider,
    GpuImages,
)
from launchwright.kernel import BootError, make_container
from launchwright.storage import StorageProvider

REPO = "registry.invalid/acme/app"


def boot_error(config: dict[str, Any]) -> BootError:
    with pytest.raises(BootError) as info:
        make_container([StorageProvider(), GpuImageProvider()], config, env_file=".env.local")
    return info.value


async def test_provider_binds_images_and_the_docker_driver(tmp_path: Path) -> None:
    container = make_container(
        [StorageProvider(), GpuImageProvider()],
        {
            "storage": {"default": "fake"},
            "gpu-image": {
                "repository": REPO,
                "root": str(tmp_path),
                "docker": {"default": "fake"},
                "diskFloor": 3,
                "overlay": {"prefix": "ovl/"},
            },
        },
    )
    images = await container.get(GpuImages)
    assert isinstance(images.docker, FakeDockerClient)
    assert images.settings.disk_floor == 3
    assert images.settings.overlay.prefix == "ovl"
    assert images.root == tmp_path.resolve()
    assert await container.get(DockerClient) is images.docker
    assert isinstance(await container.get(DockerManager), DockerManager)
    await container.close()


def test_a_missing_repository_fails_boot_with_its_key() -> None:
    error = boot_error({})
    assert error.key == "gpu-image.repository"
    assert error.module == "gpu-image"
    assert error.env_file == ".env.local"
    assert "gpu-image.repository" in str(error)


@pytest.mark.parametrize(
    ("section", "key"),
    [
        ({"repository": "Not A Repo"}, "gpu-image.repository"),
        ({"diskFloor": 0.5}, "gpu-image.diskFloor"),
        ({"keep": -1}, "gpu-image.keep"),
        ({"code": []}, "gpu-image.code"),
        ({"code": ["../x"]}, "gpu-image.code"),
        ({"localTag": "img-x"}, "gpu-image.localTag"),
        ({"unknown": 1}, "gpu-image.unknown"),
        ({"overlay": {"prefix": "../up"}}, "gpu-image.overlay.prefix"),
        ({"overlay": {"driver": "nope"}}, "gpu-image.overlay.driver"),
        ({"docker": {"default": "nope"}}, "gpu-image.docker.default"),
        (
            {"docker": {"drivers": {"cli": {"platform": "Linux"}}}},
            "gpu-image.docker.drivers.cli.platform",
        ),
    ],
)
def test_boot_names_the_bad_key(section: dict[str, Any], key: str) -> None:
    error = boot_error({"gpu-image": {"repository": REPO, **section}})
    assert error.key == key
    assert error.module == "gpu-image"
    assert key in str(error)


def test_boot_needs_the_storage_provider() -> None:
    with pytest.raises(BootError) as info:
        make_container([GpuImageProvider()], {"gpu-image": {"repository": REPO}})
    assert info.value.code == "kernel.provider.missing"

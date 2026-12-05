import hashlib
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import BootError, make_container
from launchwright.storage import StorageProvider
from launchwright.weights import Weights, WeightsLock, WeightsProvider

DATA = b"weights"
SHA = hashlib.sha256(DATA).hexdigest()


def boot_error(config: dict[str, Any]) -> BootError:
    with pytest.raises(BootError) as info:
        make_container([StorageProvider(), WeightsProvider()], config, env_file=".env.local")
    return info.value


async def test_provider_binds_weights_with_the_mirror_and_the_lock(tmp_path: Path) -> None:
    lock = tmp_path / "weights.lock"
    lock.write_text(
        f'[[set]]\nname = "x"\nsource = "s"\n'
        f'files = [{{ path = "a.bin", size = {len(DATA)}, sha256 = "{SHA}" }}]\n',
        encoding="utf-8",
    )
    container = make_container(
        [StorageProvider(), WeightsProvider()],
        {
            "storage": {"default": "fake"},
            "weights": {
                "root": str(tmp_path / "cache"),
                "lock": str(lock),
                "rehash": False,
                "mirror": {"prefix": "models/", "writeBack": False, "presign": True},
            },
        },
    )
    weights = await container.get(Weights)
    assert weights.cache.root == tmp_path / "cache"
    assert weights.rehash is False
    assert weights.mirror is not None
    assert weights.mirror.prefix == "models"
    assert weights.mirror.write_back is False
    weights.mirror.driver.put(f"models/sha256/{SHA}", DATA)
    assert weights.mirror.presign is True
    assert weights.mirror.holds(next(iter((await container.get(WeightsLock)).get("x").files)))
    await container.close()


async def test_provider_without_a_mirror(tmp_path: Path) -> None:
    container = make_container(
        [StorageProvider(), WeightsProvider()], {"weights": {"root": str(tmp_path)}}
    )
    assert (await container.get(Weights)).mirror is None
    await container.close()


@pytest.mark.parametrize(
    ("weights", "key"),
    [
        ({"root": ""}, "weights.root"),
        ({"refreshes": -1}, "weights.refreshes"),
        ({"unknown": 1}, "weights.unknown"),
        ({"mirror": {"prefix": "../up"}}, "weights.mirror.prefix"),
        ({"mirror": {"driver": "nope"}}, "weights.mirror.driver"),
        ({"mirror": {"presign": True}}, "weights.mirror.presign"),
    ],
)
def test_boot_names_the_bad_key(weights: dict[str, Any], key: str) -> None:
    error = boot_error({"weights": weights})
    assert error.key == key
    assert error.module == "weights"
    assert error.env_file == ".env.local"
    assert key in str(error)


def test_boot_needs_the_storage_provider() -> None:
    with pytest.raises(BootError) as info:
        make_container([WeightsProvider()], {})
    assert info.value.code == "kernel.provider.missing"

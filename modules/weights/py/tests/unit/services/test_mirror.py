"""The weights lock parser and ``Mirror`` read a set that ``lw assets lock`` wrote.

The fixture ``modules/assets/fixtures/assets.lock`` comes from the TS writer of the assets module,
over ``modules/assets/fixtures/data``. Its file paths are relative to ``modules/assets/fixtures``.
``lw assets push`` puts each blob at ``<store prefix>/sha256/<hex>``.
"""

import hashlib
from pathlib import Path

import httpx
import pytest
from launchwright.storage import StorageManager
from launchwright.weights import Mirror, WeightCache, Weights, WeightSet, load_lock

ASSETS = Path(__file__).resolve().parents[5] / "assets" / "fixtures"
LOCK = ASSETS / "assets.lock"
PREFIX = "seed"


@pytest.fixture
def sample() -> WeightSet:
    return load_lock(LOCK).get("sample")


@pytest.fixture
def storage(tmp_path: Path, sample: WeightSet) -> StorageManager:
    """A local store that holds every blob of the set where ``lw assets push`` puts it."""
    root = str(tmp_path / "store")
    manager = StorageManager({"default": "local", "drivers": {"local": {"root": root}}})
    for file in sample.files:
        manager.driver().put(f"{PREFIX}/sha256/{file.sha256}", (ASSETS / file.path).read_bytes())
    return manager


def test_parses_the_assets_lock_with_the_weights_parser(sample: WeightSet) -> None:
    assert sample.source == "assets:seed"
    paths = [f.path for f in sample.files]
    assert paths == ["data/empty.bin", "data/hello.txt", "data/nested/numbers.csv"]
    for file in sample.files:
        data = (ASSETS / file.path).read_bytes()
        assert (file.size, file.sha256) == (len(data), hashlib.sha256(data).hexdigest())


def test_reads_each_blob_of_the_assets_lock_through_the_mirror(
    storage: StorageManager, sample: WeightSet
) -> None:
    mirror = Mirror(storage, prefix=PREFIX)
    for file in sample.files:
        assert mirror.holds(file)
        stream = mirror.read(file)
        assert stream is not None
        assert b"".join(stream) == (ASSETS / file.path).read_bytes()


def test_fetches_a_file_of_the_assets_lock_from_the_mirror_into_the_cache(
    tmp_path: Path, storage: StorageManager, sample: WeightSet
) -> None:
    # The source "assets:<store>" has no URL form, so the mirror is the only source.
    file = next(f for f in sample.files if f.path == "data/hello.txt")
    mirror = Mirror(storage, prefix=PREFIX)
    weights = Weights(WeightCache(tmp_path / "cache"), mirror=mirror, http=httpx.Client())
    fetched = weights.fetch_file(sample, file)
    assert fetched.source == "mirror"
    assert weights.cache.blob(file.sha256).read_bytes() == (ASSETS / file.path).read_bytes()

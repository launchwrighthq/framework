from typing import Any

from launchwright.kernel import make_container
from launchwright.storage import StorageManager, StorageProvider
from launchwright.storage.drivers.storage.fake import FakeStorageDriver
from launchwright.storage.drivers.storage.s3 import S3StorageDriver


async def manager_of(storage: dict[str, Any]) -> StorageManager:
    container = make_container(
        [StorageProvider()], {"storage": storage}, env_file=".env.local", announce=False
    )
    return await container.get(StorageManager)


async def test_boots_two_fake_stores_under_two_names_and_keeps_their_objects_apart() -> None:
    fake = {"driver": "fake"}
    manager = await manager_of({"default": "media", "drivers": {"media": fake, "backups": fake}})
    media, backups = manager.driver("media"), manager.driver("backups")
    assert isinstance(media, FakeStorageDriver)
    assert isinstance(backups, FakeStorageDriver)
    media.put("t1/a.txt", "poster")
    assert (media.get("t1/a.txt"), backups.get("t1/a.txt")) == (b"poster", None)


async def test_boots_two_s3_stores_of_two_buckets_under_two_names() -> None:
    s3 = {"region": "eu-central-1", "accessKeyId": "test", "secretAccessKey": "test-secret"}
    manager = await manager_of(
        {
            "default": "media",
            "drivers": {
                "media": {"driver": "s3", "bucket": "media", **s3},
                "archive": {"driver": "s3", "bucket": "archive", **s3},
            },
        }
    )
    stores = [manager.driver(name) for name in ("media", "archive")]
    buckets = [s.config.bucket for s in stores if isinstance(s, S3StorageDriver)]
    assert buckets == ["media", "archive"]

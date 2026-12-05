"""The multipart part-size rule of S3Emulator, as AWS S3 and MinIO apply it."""

import pytest
from botocore.exceptions import ClientError
from launchwright.kernel import LaunchwrightError
from launchwright.storage import MIN_PART_SIZE, S3StorageDriver
from launchwright.storage.testing import S3Emulator

CFG = {
    "bucket": "media",
    "region": "eu-central-1",
    "endpoint": "https://s3.example.test",
    "accessKeyId": "AKIDEXAMPLE",
    "secretAccessKey": "secret-for-tests",
}


def emulated() -> tuple[S3StorageDriver, S3Emulator]:
    driver = S3StorageDriver(CFG)
    return driver, S3Emulator(driver.client)


def test_refuses_a_small_part_before_the_last_with_entity_too_small() -> None:
    driver, emulator = emulated()
    upload = driver.create_multipart("t1/w.bin")
    driver.upload_part("t1/w.bin", upload, 1, b"aaa")
    driver.upload_part("t1/w.bin", upload, 2, b"bbb")
    with pytest.raises(LaunchwrightError) as info:
        driver.complete_multipart("t1/w.bin", upload)
    assert info.value.code == "storage.s3.request"
    cause = info.value.__cause__
    assert isinstance(cause, ClientError)
    assert cause.response["Error"]["Code"] == "EntityTooSmall"
    assert cause.response["ResponseMetadata"]["HTTPStatusCode"] == 400
    assert driver.head("t1/w.bin") is None
    assert upload in emulator.uploads


def test_accepts_a_small_last_part_after_a_part_of_the_minimum_size() -> None:
    driver, _ = emulated()
    first = b"a" * MIN_PART_SIZE
    upload = driver.create_multipart("t1/w.bin")
    driver.upload_part("t1/w.bin", upload, 2, b"bbb")
    driver.upload_part("t1/w.bin", upload, 1, first)
    driver.complete_multipart("t1/w.bin", upload)
    assert driver.get("t1/w.bin") == first + b"bbb"

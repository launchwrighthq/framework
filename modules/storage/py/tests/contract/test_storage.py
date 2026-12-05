import tempfile

from launchwright.kernel.testing import contract_tests
from launchwright.storage import BunnyStorageDriver, LocalStorageDriver, S3StorageDriver
from launchwright.storage.testing import (
    STORAGE_CONTRACT,
    STORAGE_UPLOAD_CONTRACT,
    FakeStorageDriver,
    S3Emulator,
)

from ..support.bunny import BunnyEmulator

CREDENTIALS = {
    "accessKeyId": "AKIDEXAMPLE",
    "secretAccessKey": "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
}


def make_local() -> LocalStorageDriver:
    return LocalStorageDriver(
        {
            "root": tempfile.mkdtemp(prefix="lw-storage-"),
            "baseUrl": "http://localhost:3000/_storage",
            "signingKey": "local-signing-key-for-tests-only-0123456789",
        }
    )


def make_local_without_presign() -> LocalStorageDriver:
    return LocalStorageDriver({"root": tempfile.mkdtemp(prefix="lw-storage-")})


def make_s3() -> S3StorageDriver:
    driver = S3StorageDriver(
        {
            "bucket": "media",
            "region": "auto",
            "endpoint": "https://acc.r2.cloudflarestorage.com",
            "forcePathStyle": True,
            **CREDENTIALS,
        }
    )
    S3Emulator(driver.client, page_size=2)
    return driver


def make_bunny() -> BunnyStorageDriver:
    bunny = BunnyEmulator("lw-test", "zone-password")
    return BunnyStorageDriver(
        {"zone": "lw-test", "accessKey": "zone-password"}, client=bunny.client()
    )


test_fake = contract_tests(STORAGE_CONTRACT, FakeStorageDriver)
test_local = contract_tests(STORAGE_CONTRACT, make_local)
test_local_without_presign = contract_tests(STORAGE_CONTRACT, make_local_without_presign)
test_s3 = contract_tests(STORAGE_CONTRACT, make_s3)
test_bunny = contract_tests(STORAGE_CONTRACT, make_bunny)

test_upload_fake = contract_tests(STORAGE_UPLOAD_CONTRACT, FakeStorageDriver)
test_upload_local = contract_tests(STORAGE_UPLOAD_CONTRACT, make_local)
test_upload_s3 = contract_tests(STORAGE_UPLOAD_CONTRACT, make_s3)
test_upload_bunny = contract_tests(STORAGE_UPLOAD_CONTRACT, make_bunny)

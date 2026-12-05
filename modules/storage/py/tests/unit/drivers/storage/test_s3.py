"""Exact S3 requests of the s3 driver, checked with botocore Stubber."""

import base64
import hashlib
from datetime import UTC, datetime
from io import BytesIO
from typing import Any

import pytest
from botocore.response import StreamingBody
from botocore.stub import Stubber
from launchwright.kernel import LaunchwrightError
from launchwright.storage import S3Config, S3StorageDriver, object_sha256
from launchwright.storage.drivers.storage.s3 import COPY_LIMIT, COPY_PART_SIZE
from launchwright.storage.testing import S3Emulator
from pydantic import ValidationError

SHA = hashlib.sha256(b"weights").hexdigest()
SHA_B64 = base64.b64encode(hashlib.sha256(b"weights").digest()).decode()

CFG = {
    "bucket": "media",
    "region": "eu-central-1",
    "accessKeyId": "AKIDEXAMPLE",
    "secretAccessKey": "secret-for-tests",
}


def stubbed() -> tuple[S3StorageDriver, Stubber]:
    driver = S3StorageDriver(CFG)
    return driver, Stubber(driver.client)


def test_put_sends_the_options_and_the_s3_provider_options() -> None:
    driver, stub = stubbed()
    stub.add_response(
        "put_object",
        {"ETag": '"e"'},
        {
            "Bucket": "media",
            "Key": "t1/a.jpg",
            "Body": b"x",
            "ContentType": "image/jpeg",
            "CacheControl": "public, max-age=31536000, immutable",
            "Metadata": {"owner": "u1"},
            "StorageClass": "STANDARD_IA",
        },
    )
    with stub:
        driver.put(
            "t1/a.jpg",
            "x",
            content_type="image/jpeg",
            cache_control="public, max-age=31536000, immutable",
            metadata={"owner": "u1"},
            provider_options={"s3": {"StorageClass": "STANDARD_IA"}, "bunny": {"Ignored": "yes"}},
        )
    stub.assert_no_pending_responses()


def test_get_reads_the_body_and_gives_none_for_no_such_key() -> None:
    driver, stub = stubbed()
    stub.add_response(
        "get_object",
        {"Body": StreamingBody(BytesIO(b"hello"), 5)},
        {"Bucket": "media", "Key": "t1/a.txt"},
    )
    stub.add_client_error("get_object", "NoSuchKey", http_status_code=404)
    with stub:
        assert driver.get("t1/a.txt") == b"hello"
        assert driver.get("t1/b.txt") is None


def test_head_strips_the_etag_quotes() -> None:
    driver, stub = stubbed()
    modified = datetime(2026, 1, 2, tzinfo=UTC)
    stub.add_response(
        "head_object",
        {
            "ContentLength": 3,
            "ContentType": "text/plain",
            "ETag": '"abc"',
            "LastModified": modified,
        },
        {"Bucket": "media", "Key": "t1/a.txt"},
    )
    stub.add_client_error("head_object", "404", http_status_code=404)
    with stub:
        info = driver.head("t1/a.txt")
        assert info is not None
        assert (info.size, info.content_type, info.etag, info.last_modified) == (
            3,
            "text/plain",
            "abc",
            modified,
        )
        assert driver.head("t1/none.txt") is None


def test_copy_is_server_side_asks_for_a_sha256_and_maps_no_such_key() -> None:
    driver, stub = stubbed()
    stub.add_response(
        "head_object", {"ContentLength": 3, "ETag": '"e"'}, {"Bucket": "media", "Key": "t1/a.txt"}
    )
    stub.add_response(
        "copy_object",
        {"CopyObjectResult": {"ETag": '"e"', "ChecksumSHA256": SHA_B64}},
        {
            "Bucket": "media",
            "Key": "t1/b.txt",
            "CopySource": {"Bucket": "media", "Key": "t1/a.txt"},
            "ChecksumAlgorithm": "SHA256",
        },
    )
    stub.add_client_error("head_object", "404", http_status_code=404)
    with stub:
        driver.copy("t1/a.txt", "t1/b.txt")
        with pytest.raises(LaunchwrightError) as info:
            driver.copy("t1/none.txt", "t1/b.txt")
    assert info.value.code == "storage.not_found"
    stub.assert_no_pending_responses()


def test_copy_gives_the_target_a_checksum_so_its_sha256_needs_no_read() -> None:
    driver = S3StorageDriver({**CFG, "endpoint": "https://s3.example.test"})
    emulator = S3Emulator(driver.client)
    driver.put("t1/w.bin", b"weights")
    driver.copy("t1/w.bin", "t1/copy.bin")
    emulator.calls.clear()
    assert object_sha256(driver, "t1/copy.bin") == SHA
    assert [op for op, _ in emulator.calls] == ["HeadObject", "HeadObject"]


def test_copy_without_checksum_sends_no_algorithm_and_replaces_the_metadata() -> None:
    driver, stub = stubbed()
    stub.add_response(
        "head_object",
        {"ContentLength": 3, "ContentType": "text/plain", "CacheControl": "no-cache"},
        {"Bucket": "media", "Key": "t1/a.txt"},
    )
    stub.add_response(
        "copy_object",
        {"CopyObjectResult": {"ETag": '"e"'}},
        {
            "Bucket": "media",
            "Key": "t1/b.txt",
            "CopySource": {"Bucket": "media", "Key": "t1/a.txt"},
            "MetadataDirective": "REPLACE",
            "Metadata": {"owner": "b"},
            "ContentType": "text/plain",
            "CacheControl": "no-cache",
        },
    )
    with stub:
        driver.copy("t1/a.txt", "t1/b.txt", metadata={"owner": "b"}, checksum=False)
    stub.assert_no_pending_responses()


def _stub_part_copy(stub: Stubber, *, checksum: bool, content_type: str = "video/mp4") -> None:
    """The requests of a copy of ``t1/big.bin`` (one byte above the copy limit) to ``t1/copy.bin``.
    With ``checksum``, the upload asks for SHA-256 and each part result gives one.
    ``content_type`` is the type that the upload of the target asks for."""
    size = COPY_LIMIT + 1
    source = {"Bucket": "media", "Key": "t1/big.bin"}
    algorithm = {"ChecksumAlgorithm": "SHA256"} if checksum else {}
    stub.add_response(
        "head_object",
        {
            "ContentLength": size,
            "ETag": '"src"',
            "ContentType": "video/mp4",
            "CacheControl": "no-cache",
            "Metadata": {"owner": "u1"},
        },
        source,
    )
    stub.add_response(
        "create_multipart_upload",
        {"UploadId": "u1"},
        {
            "Bucket": "media",
            "Key": "t1/copy.bin",
            "ContentType": content_type,
            "CacheControl": "no-cache",
            "Metadata": {"owner": "u1"},
            **algorithm,
        },
    )
    upload = {"Bucket": "media", "Key": "t1/copy.bin", "UploadId": "u1"}
    starts = range(0, size, COPY_PART_SIZE)
    parts: list[dict[str, Any]] = []
    for number, start in enumerate(starts, start=1):
        end = min(start + COPY_PART_SIZE, size) - 1
        part_sum = {"ChecksumSHA256": f"sha-{number}"} if checksum else {}
        stub.add_response(
            "upload_part_copy",
            {"CopyPartResult": {"ETag": f'"p{number}"', **part_sum}},
            {
                **upload,
                "PartNumber": number,
                "CopySource": source,
                "CopySourceIfMatch": '"src"',
                "CopySourceRange": f"bytes={start}-{end}",
            },
        )
        parts.append({"PartNumber": number, "ETag": f'"p{number}"', **part_sum})
    stub.add_response(
        "complete_multipart_upload", {}, {**upload, "MultipartUpload": {"Parts": parts}}
    )


def test_copies_an_object_above_the_copy_limit_in_ranged_parts() -> None:
    driver, stub = stubbed()
    _stub_part_copy(stub, checksum=False)
    with stub:
        driver.copy("t1/big.bin", "t1/copy.bin", checksum=False)
    stub.assert_no_pending_responses()


def test_asks_for_sha256_part_checksums_in_a_copy_above_the_copy_limit() -> None:
    driver, stub = stubbed()
    _stub_part_copy(stub, checksum=True)
    with stub:
        driver.copy("t1/big.bin", "t1/copy.bin")
    stub.assert_no_pending_responses()


def test_gives_the_content_type_to_a_copy_above_the_copy_limit() -> None:
    driver, stub = stubbed()
    _stub_part_copy(stub, checksum=False, content_type="video/quicktime")
    with stub:
        driver.copy("t1/big.bin", "t1/copy.bin", checksum=False, content_type="video/quicktime")
    stub.assert_no_pending_responses()


def test_copy_with_a_content_type_keeps_the_metadata_and_cache_control_of_the_source() -> None:
    driver, stub = stubbed()
    stub.add_response(
        "head_object",
        {
            "ContentLength": 3,
            "ContentType": "text/plain",
            "CacheControl": "no-cache",
            "Metadata": {"owner": "a"},
        },
        {"Bucket": "media", "Key": "t1/a.txt"},
    )
    stub.add_response(
        "copy_object",
        {"CopyObjectResult": {"ETag": '"e"'}},
        {
            "Bucket": "media",
            "Key": "t1/b.md",
            "CopySource": {"Bucket": "media", "Key": "t1/a.txt"},
            "MetadataDirective": "REPLACE",
            "Metadata": {"owner": "a"},
            "ContentType": "text/markdown",
            "CacheControl": "no-cache",
            "ChecksumAlgorithm": "SHA256",
        },
    )
    with stub:
        driver.copy("t1/a.txt", "t1/b.md", content_type="text/markdown")
    stub.assert_no_pending_responses()


def test_aborts_the_part_copy_when_a_part_fails() -> None:
    driver, stub = stubbed()
    stub.add_response("head_object", {"ContentLength": COPY_LIMIT + 1, "ETag": '"src"'})
    stub.add_response("create_multipart_upload", {"UploadId": "u1"})
    stub.add_client_error("upload_part_copy", "PreconditionFailed", http_status_code=412)
    stub.add_response(
        "abort_multipart_upload",
        {},
        {"Bucket": "media", "Key": "t1/copy.bin", "UploadId": "u1"},
    )
    with stub, pytest.raises(LaunchwrightError) as info:
        driver.copy("t1/big.bin", "t1/copy.bin")
    assert info.value.code == "storage.s3.request"
    assert info.value.context["op"] == "UploadPartCopy"
    stub.assert_no_pending_responses()


def test_delete_prefix_pages_and_batches() -> None:
    driver, stub = stubbed()
    page1: dict[str, Any] = {
        "Contents": [{"Key": "p/1"}, {"Key": "p/2"}],
        "IsTruncated": True,
        "NextContinuationToken": "t2",
    }
    stub.add_response("list_objects_v2", page1, {"Bucket": "media", "Prefix": "p/"})
    stub.add_response(
        "delete_objects",
        {},
        {"Bucket": "media", "Delete": {"Objects": [{"Key": "p/1"}, {"Key": "p/2"}], "Quiet": True}},
    )
    stub.add_response(
        "list_objects_v2",
        {"Contents": [{"Key": "p/3"}], "IsTruncated": False},
        {"Bucket": "media", "Prefix": "p/", "ContinuationToken": "t2"},
    )
    stub.add_response(
        "delete_objects",
        {},
        {"Bucket": "media", "Delete": {"Objects": [{"Key": "p/3"}], "Quiet": True}},
    )
    with stub:
        assert driver.delete_prefix("p/") == 3
    stub.assert_no_pending_responses()


def test_errors_are_wrapped_without_the_secret() -> None:
    driver, stub = stubbed()
    stub.add_client_error("get_object", "AccessDenied", http_status_code=403)
    with stub, pytest.raises(LaunchwrightError) as info:
        driver.get("t1/a.txt")
    assert info.value.code == "storage.s3.request"
    assert info.value.context["status"] == 403
    assert info.value.__cause__ is not None
    assert "secret-for-tests" not in str(info.value)


def test_signs_a_checked_put_to_the_checksum_header() -> None:
    driver = S3StorageDriver(CFG)
    checked = driver.presign_checked("t1/w.bin", sha256=SHA, expires_in=60)
    assert checked.headers == {"x-amz-checksum-sha256": SHA_B64}
    assert "X-Amz-SignedHeaders=host%3Bx-amz-checksum-sha256" in checked.url


def test_reads_the_full_object_checksum_and_drops_a_composite_one() -> None:
    driver, stub = stubbed()
    expected = {"Bucket": "media", "Key": "t1/w.bin", "ChecksumMode": "ENABLED"}
    stub.add_response(
        "head_object", {"ChecksumSHA256": SHA_B64, "ChecksumType": "FULL_OBJECT"}, expected
    )
    stub.add_response(
        "head_object", {"ChecksumSHA256": SHA_B64, "ChecksumType": "COMPOSITE"}, expected
    )
    stub.add_response("head_object", {}, expected)
    with stub:
        assert driver.checksum("t1/w.bin") == SHA
        assert driver.checksum("t1/w.bin") is None
        assert driver.checksum("t1/w.bin") is None
    stub.assert_no_pending_responses()


def test_drops_a_composite_checksum_with_a_part_count_and_no_checksum_type() -> None:
    driver, stub = stubbed()
    expected = {"Bucket": "media", "Key": "t1/copy.bin", "ChecksumMode": "ENABLED"}
    stub.add_response("head_object", {"ChecksumSHA256": f"{SHA_B64}-2"}, expected)
    with stub:
        assert driver.checksum("t1/copy.bin") is None
    stub.assert_no_pending_responses()


def test_completes_an_upload_from_every_listed_page_of_parts() -> None:
    driver, stub = stubbed()
    base = {"Bucket": "media", "Key": "t1/w.bin", "UploadId": "u1"}
    stub.add_response(
        "list_parts",
        {
            "Parts": [{"PartNumber": 2, "ETag": '"b"'}],
            "IsTruncated": True,
            "NextPartNumberMarker": 2,
        },
        {**base, "PartNumberMarker": 0},
    )
    stub.add_response(
        "list_parts",
        {"Parts": [{"PartNumber": 1, "ETag": '"a"'}], "IsTruncated": False},
        {**base, "PartNumberMarker": 2},
    )
    parts = [{"PartNumber": 1, "ETag": '"a"'}, {"PartNumber": 2, "ETag": '"b"'}]
    stub.add_response(
        "complete_multipart_upload", {}, {**base, "MultipartUpload": {"Parts": parts}}
    )
    with stub:
        driver.complete_multipart("t1/w.bin", "u1")
    stub.assert_no_pending_responses()


def test_object_sha256_hashes_the_body_when_the_store_keeps_no_checksum() -> None:
    driver = S3StorageDriver({**CFG, "endpoint": "https://s3.example.test"})
    emulator = S3Emulator(driver.client)
    driver.put("t1/w.bin", b"weights")
    assert object_sha256(driver, "t1/w.bin") == SHA
    driver.put("t1/c.bin", b"weights", provider_options={"s3": {"ChecksumAlgorithm": "SHA256"}})
    emulator.calls.clear()
    assert object_sha256(driver, "t1/c.bin") == SHA
    assert [op for op, _ in emulator.calls] == ["HeadObject", "HeadObject"]


def test_half_a_key_pair_names_the_missing_key() -> None:
    with pytest.raises(KeyError, match="secretAccessKey"):
        S3StorageDriver({"bucket": "b", "accessKeyId": "AKID"})


def test_reads_an_empty_key_pair_as_the_default_credential_chain() -> None:
    config = S3Config.model_validate({"bucket": "b", "accessKeyId": "", "secretAccessKey": ""})
    assert (config.access_key_id, config.secret_access_key) == (None, None)
    assert config.credentials == "chain"


@pytest.mark.parametrize(
    ("keys", "missing"),
    [
        ({}, "accessKeyId"),
        ({"accessKeyId": "", "secretAccessKey": ""}, "accessKeyId"),
        ({"accessKeyId": "AKID", "secretAccessKey": ""}, "secretAccessKey"),
        ({"accessKeyId": "", "secretAccessKey": "secret"}, "accessKeyId"),
    ],
)
def test_refuses_static_credentials_with_an_empty_key_and_names_it(
    keys: dict[str, str], missing: str
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        S3StorageDriver({"bucket": "b", "credentials": "static", **keys})
    assert info.value.code == "storage.s3.credentials"
    assert info.value.context == {"key": missing}


def test_builds_a_client_with_static_credentials_and_both_keys() -> None:
    driver = S3StorageDriver({**CFG, "credentials": "static"})
    credentials = driver.client._request_signer._credentials
    assert credentials is not None
    assert credentials.access_key == CFG["accessKeyId"]


def test_refuses_a_credentials_mode_other_than_static_or_chain() -> None:
    with pytest.raises(ValidationError):
        S3Config.model_validate({**CFG, "credentials": "ambient"})


def test_gives_the_client_the_connect_and_read_timeout_of_timeout_ms() -> None:
    driver = S3StorageDriver({**CFG, "timeoutMs": 2500})
    assert driver.client.meta.config.connect_timeout == 2.5
    assert driver.client.meta.config.read_timeout == 2.5

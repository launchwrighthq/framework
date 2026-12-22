"""The contract suite of the ``storage`` driver kind. The cases mirror the TS suite.

Use it in a test module: ``test_my_driver = contract_tests(STORAGE_CONTRACT, make_driver)``.
Each case gets a new, empty store.
"""

from __future__ import annotations

import hashlib
import io
from collections.abc import Callable

from launchwright.kernel import LaunchwrightError, module_fixture
from launchwright.kernel.testing import ContractCase, define_contract
from launchwright.storage.drivers.storage.contract import (
    CAPABILITIES,
    MIN_PART_SIZE,
    STORAGE_SPEC_VERSION,
    ChecksumStorageDriver,
    MultipartStorageDriver,
    StorageDriver,
    StreamingStorageDriver,
    object_sha256,
    open_stream,
)


def _raises(code: str, fn: Callable[[], object]) -> None:
    try:
        fn()
    except LaunchwrightError as e:
        assert e.code == code, f"expected {code}, got {e.code}"
        return
    raise AssertionError(f"expected LaunchwrightError {code}")


def _keys(d: StorageDriver, prefix: str) -> list[str]:
    return sorted(item.key for item in d.list(prefix))


def known_capabilities(d: StorageDriver) -> None:
    assert d.capabilities <= CAPABILITIES, d.capabilities


def put_then_get(d: StorageDriver) -> None:
    d.put("t1/a/one.txt", "hello")
    d.put("t1/a/two.bin", bytes([0, 1, 2, 255]))
    d.put("t1/a/three.txt", io.BytesIO(b"stream"))
    assert d.get("t1/a/one.txt") == b"hello"
    assert d.get("t1/a/two.bin") == bytes([0, 1, 2, 255])
    assert d.get("t1/a/three.txt") == b"stream"


def put_replaces(d: StorageDriver) -> None:
    d.put("t1/doc.txt", "first")
    d.put("t1/doc.txt", "second version")
    assert d.get("t1/doc.txt") == b"second version"
    info = d.head("t1/doc.txt")
    assert info is not None
    assert info.size == 14


def missing_is_none(d: StorageDriver) -> None:
    assert d.get("t1/missing.txt") is None
    assert d.head("t1/missing.txt") is None


def head_facts(d: StorageDriver) -> None:
    d.put("t1/media/42/poster.g1.jpg", "jpeg-bytes", content_type="image/jpeg")
    info = d.head("t1/media/42/poster.g1.jpg")
    assert info is not None
    assert info.key == "t1/media/42/poster.g1.jpg"
    assert info.size == 10
    if info.content_type is not None:
        assert info.content_type == "image/jpeg"


def delete_object(d: StorageDriver) -> None:
    d.put("t1/gone.txt", "x")
    d.delete("t1/gone.txt")
    assert d.head("t1/gone.txt") is None
    d.delete("t1/gone.txt")


def list_prefix(d: StorageDriver) -> None:
    keys = [
        "t1/media/1/a.jpg",
        "t1/media/1/b.jpg",
        "t1/media/2/c.jpg",
        "t1/mediax/d.jpg",
        "t2/media/1/e.jpg",
    ]
    for key in keys:
        d.put(key, key)
    assert _keys(d, "t1/media/") == keys[:3]
    assert _keys(d, "t1/media") == keys[:4]
    assert _keys(d, "t3/") == []
    [only] = list(d.list("t1/media/2/"))
    assert only.size == len("t1/media/2/c.jpg")


def delete_prefix(d: StorageDriver) -> None:
    for key in ["t1/x/1.txt", "t1/x/2/3.txt", "t1/y/4.txt"]:
        d.put(key, "v")
    assert d.delete_prefix("t1/x/") == 2
    assert _keys(d, "t1/") == ["t1/y/4.txt"]
    _raises("storage.prefix.empty", lambda: d.delete_prefix(""))


def copy_object(d: StorageDriver) -> None:
    d.put("t1/src.txt", "copy me", content_type="text/plain")
    d.copy("t1/src.txt", "t1/dst/copy.txt")
    assert d.get("t1/dst/copy.txt") == b"copy me"
    assert d.get("t1/src.txt") == b"copy me"
    _raises("storage.not_found", lambda: d.copy("t1/none.txt", "t1/other.txt"))


def copy_metadata(d: StorageDriver) -> None:
    try:
        d.put("t1/src.txt", "copy me", content_type="text/plain", metadata={"owner": "a"})
    except LaunchwrightError as e:
        assert e.code == "storage.option.unsupported", e.code
        d.put("t1/src.txt", "copy me")
        _raises(
            "storage.option.unsupported",
            lambda: d.copy("t1/src.txt", "t1/dst.txt", metadata={"owner": "b"}),
        )
        return
    d.copy("t1/src.txt", "t1/same.txt")
    d.copy("t1/src.txt", "t1/dst.txt", metadata={"owner": "b"})
    same, target, source = d.head("t1/same.txt"), d.head("t1/dst.txt"), d.head("t1/src.txt")
    assert same is not None and target is not None and source is not None
    assert dict(same.metadata) == {"owner": "a"}
    assert dict(target.metadata) == {"owner": "b"}
    assert target.content_type == "text/plain"
    assert dict(source.metadata) == {"owner": "a"}
    assert d.get("t1/dst.txt") == b"copy me"


def copy_content_type(d: StorageDriver) -> None:
    metadata: dict[str, str] | None = {"owner": "a"}
    try:
        d.put("t1/src.txt", "copy me", content_type="text/plain", metadata=metadata)
    except LaunchwrightError as e:
        assert e.code == "storage.option.unsupported", e.code
        metadata = None
        d.put("t1/src.txt", "copy me", content_type="text/plain")
    d.copy("t1/src.txt", "t1/dst.md", content_type="text/markdown")
    source, target = d.head("t1/src.txt"), d.head("t1/dst.md")
    assert source is not None and target is not None
    if source.content_type is not None:
        assert source.content_type == "text/plain"
        assert target.content_type == "text/markdown"
    if metadata is not None:
        assert dict(target.metadata) == metadata
    assert d.get("t1/dst.md") == b"copy me"
    _raises(
        "storage.not_found",
        lambda: d.copy("t1/none.txt", "t1/other.md", content_type="text/markdown"),
    )


def copy_without_checksum(d: StorageDriver) -> None:
    d.put("t1/src.bin", bytes([9, 8, 7]))
    d.copy("t1/src.bin", "t1/dst.bin", checksum=False)
    assert d.get("t1/dst.bin") == bytes([9, 8, 7])
    _raises("storage.not_found", lambda: d.copy("t1/none.bin", "t1/other.bin", checksum=False))


def wide_keys(d: StorageDriver) -> None:
    d.put("t1/dt=2026-11-20/a.txt", "part")
    d.put("t1/.thumbs/a.txt", "thumb")
    assert d.get("t1/dt=2026-11-20/a.txt") == b"part"
    assert d.get("t1/.thumbs/a.txt") == b"thumb"
    assert _keys(d, "t1/") == ["t1/.thumbs/a.txt", "t1/dt=2026-11-20/a.txt"]
    assert _keys(d, "t1/.th") == ["t1/.thumbs/a.txt"]
    d.copy("t1/.thumbs/a.txt", "t1/.thumbs/b.txt")
    assert d.get("t1/.thumbs/b.txt") == b"thumb"


def invalid_keys(d: StorageDriver) -> None:
    for key in ["", "../etc/passwd", "/abs", "t1/..", "t1/./x", "t1//x", "t1/a b", "t1/p.g0.jpg"]:
        _raises("storage.key.invalid", lambda key=key: d.put(key, "x"))  # type: ignore[misc]
    _raises("storage.key.invalid", lambda: d.get("t1/../x"))


def presign(d: StorageDriver) -> None:
    if not d.supports("presign"):
        _raises(
            "storage.capability.missing",
            lambda: d.presign("t1/a.txt", method="GET", expires_in=60),
        )
        return
    get = d.presign("t1/media/1/a.jpg", method="GET", expires_in=60)
    assert get.split("?")[0].endswith("/t1/media/1/a.jpg"), get
    put = d.presign("t1/media/1/a.jpg", method="PUT", expires_in=60, content_type="image/jpeg")
    assert put != get
    _raises("storage.presign.expires", lambda: d.presign("t1/a.txt", method="GET", expires_in=0))
    _raises(
        "storage.presign.expires", lambda: d.presign("t1/a.txt", method="GET", expires_in=604801)
    )
    _raises("storage.key.invalid", lambda: d.presign("../a", method="GET", expires_in=60))


def stream(d: StorageDriver) -> None:
    body = bytes(range(256)) * 10
    d.put("t1/big.bin", body)
    whole = open_stream(d, "t1/big.bin", chunk_size=1000)
    assert whole is not None
    with whole:
        assert b"".join(whole) == body
    assert open_stream(d, "t1/missing.bin") is None
    if not d.supports("stream"):
        return
    assert isinstance(d, StreamingStorageDriver)
    s = d.get_stream("t1/big.bin", chunk_size=1000)
    assert s is not None
    chunks = list(s)
    assert s.closed
    assert len(chunks) == 3 and all(0 < len(c) <= 1000 for c in chunks)
    assert b"".join(chunks) == body
    assert d.get_stream("t1/missing.bin") is None
    opened = d.get_stream("t1/big.bin")
    assert opened is not None
    opened.close()
    assert opened.closed
    _raises("storage.key.invalid", lambda: d.get_stream("../a"))


CASES = module_fixture("launchwright.storage", "contract")

STORAGE_CONTRACT = define_contract(
    "storage",
    STORAGE_SPEC_VERSION,
    [
        ContractCase("names only known capabilities", known_capabilities),
        ContractCase(
            "put then get gives the same bytes for text, bytes and a stream", put_then_get
        ),
        ContractCase("put replaces an object", put_replaces),
        ContractCase("get and head give nothing for a missing key", missing_is_none),
        ContractCase(
            "head gives the key, the size and the content type when the driver keeps it", head_facts
        ),
        ContractCase("delete removes an object and ignores a missing key", delete_object),
        ContractCase("list gives every key under a prefix, nested keys included", list_prefix),
        ContractCase(
            "delete by prefix deletes only the keys under the prefix and counts them", delete_prefix
        ),
        ContractCase("copy makes a second object and keeps the source", copy_object),
        ContractCase(
            "copy with metadata replaces the metadata of the target and keeps the source",
            copy_metadata,
        ),
        ContractCase(
            "copy with a content type sets the type of the target and keeps the source",
            copy_content_type,
        ),
        ContractCase("copy without a checksum gives the same bytes", copy_without_checksum),
        ContractCase(
            "a key with an equals sign or a leading dot goes through put, get, list and copy",
            wide_keys,
        ),
        ContractCase("refuses an invalid key", invalid_keys),
        ContractCase("presign gives a URL with the capability and refuses without it", presign),
        ContractCase(
            "get stream gives the body with the capability stream, and is absent without it", stream
        ),
    ],
    cases_file=CASES / "storage.cases.json",
)


def multipart(d: StorageDriver) -> None:
    if not d.supports("multipart"):
        return
    assert isinstance(d, MultipartStorageDriver)
    # S3 refuses a part under MIN_PART_SIZE unless it is the last, so two parts have that size.
    parts = {1: b"a" * MIN_PART_SIZE, 2: b"b" * MIN_PART_SIZE, 3: b"ccc"}
    upload = d.create_multipart("t1/w/shard.bin", content_type="application/octet-stream")
    for number in (3, 1, 2):
        d.upload_part("t1/w/shard.bin", upload, number, parts[number])
    assert d.head("t1/w/shard.bin") is None
    d.complete_multipart("t1/w/shard.bin", upload)
    assert d.get("t1/w/shard.bin") == parts[1] + parts[2] + parts[3]
    _raises("storage.multipart.part", lambda: d.upload_part("t1/w/x.bin", upload, 0, b"x"))
    empty = d.create_multipart("t1/w/empty.bin")
    _raises("storage.multipart.empty", lambda: d.complete_multipart("t1/w/empty.bin", empty))
    dropped = d.create_multipart("t1/w/dropped.bin")
    d.upload_part("t1/w/dropped.bin", dropped, 1, b"x")
    d.abort_multipart("t1/w/dropped.bin", dropped)
    d.abort_multipart("t1/w/dropped.bin", dropped)
    assert d.head("t1/w/dropped.bin") is None
    _raises("storage.multipart.unknown", lambda: d.complete_multipart("t1/w/dropped.bin", dropped))
    if d.supports("presign"):
        url = d.presign_part("t1/w/shard.bin", "upload-9", 7, expires_in=60)
        assert "partNumber=7" in url and "uploadId=upload-9" in url, url


def checksum(d: StorageDriver) -> None:
    body = b"weights" * 100
    digest = hashlib.sha256(body).hexdigest()
    d.put("t1/sum.bin", body)
    assert object_sha256(d, "t1/sum.bin") == digest
    assert object_sha256(d, "t1/missing.bin") is None
    if not d.supports("checksum"):
        return
    assert isinstance(d, ChecksumStorageDriver)
    checked = d.presign_checked("t1/up.bin", sha256=digest, expires_in=60)
    assert set(checked.headers) == {"x-amz-checksum-sha256"}
    _raises(
        "storage.checksum.invalid",
        lambda: d.presign_checked("t1/up.bin", sha256="xyz", expires_in=60),
    )
    _raises("storage.not_found", lambda: d.checksum("t1/missing.bin"))


def upload_ids(d: StorageDriver) -> None:
    if not d.supports("multipart"):
        return
    assert isinstance(d, MultipartStorageDriver)
    first = d.create_multipart("t1/w/first.bin")
    second = d.create_multipart("t1/w/second.bin")
    d.abort_multipart("t1/w/first.bin", first)
    third = d.create_multipart("t1/w/third.bin")
    assert len({first, second, third}) == 3
    d.upload_part("t1/w/second.bin", second, 1, b"second")
    d.complete_multipart("t1/w/second.bin", second)
    assert d.get("t1/w/second.bin") == b"second"
    d.abort_multipart("t1/w/third.bin", third)


#: The upload cases of the Python side: multipart calls and checksums. The TS driver kind has
#: no such calls yet, so they have their own kind and cases file.
STORAGE_UPLOAD_CONTRACT = define_contract(
    "storage.upload",
    STORAGE_SPEC_VERSION,
    [
        ContractCase(
            "multipart joins the parts in part order and exists only after complete", multipart
        ),
        ContractCase(
            "the stored SHA-256 equals the hash of the body, and a checked PUT carries it",
            checksum,
        ),
        ContractCase("an upload id is never given twice, also after an upload ended", upload_ids),
    ],
    cases_file=CASES / "upload.cases.json",
)

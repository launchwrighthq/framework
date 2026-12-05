"""Exact Bunny Storage requests of the bunny driver, against the recorded responses."""

from datetime import UTC, datetime

import httpx
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.storage import BunnyStorageDriver, ObjectInfo, StorageManager

from ....support.bunny import BUNNY, BunnyEmulator

ZONE = "lw-test"
KEY = "zone-password"
JPEG_SHA256 = "0111DBC398B94EACDA6759809C050530868EE7E313B3381C2F95CE8B55331C50"


def driver(region: str | None = None) -> tuple[BunnyStorageDriver, BunnyEmulator]:
    host = f"https://{region}.storage.bunnycdn.com" if region and region != "de" else None
    bunny = BunnyEmulator(ZONE, KEY, **({"host": host} if host else {}))
    cfg = {"zone": ZONE, "accessKey": KEY, **({"region": region} if region else {})}
    return BunnyStorageDriver(cfg, client=bunny.client()), bunny


def test_sends_put_to_the_region_host_with_the_access_key_and_checksum() -> None:
    d, bunny = driver("ny")
    d.put("t1/media/cover.jpg", "jpeg-bytes", content_type="image/jpeg")
    sent = bunny.calls[0]
    assert sent.method == "PUT"
    assert str(sent.url) == "https://ny.storage.bunnycdn.com/lw-test/t1/media/cover.jpg"
    assert sent.headers["accesskey"] == KEY
    assert sent.headers["content-type"] == "image/jpeg"
    assert sent.headers["checksum"] == JPEG_SHA256


def test_uses_the_main_host_for_the_default_region() -> None:
    d, bunny = driver()
    d.put("t1/a.txt", "x")
    assert str(bunny.calls[0].url) == "https://storage.bunnycdn.com/lw-test/t1/a.txt"


def test_reads_head_from_the_recorded_directory_listing() -> None:
    listing = BUNNY["list"]
    client = httpx.Client(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json=listing["body"]))
    )
    d = BunnyStorageDriver({"zone": ZONE, "accessKey": KEY}, client=client)
    assert d.head("t1/media/cover.jpg") == ObjectInfo(
        key="t1/media/cover.jpg",
        size=10,
        etag=JPEG_SHA256,
        last_modified=datetime(2026, 1, 2, 3, 4, 6, tzinfo=UTC),
    )
    assert d.head("t1/media/42") is None


def test_copies_through_this_process_with_one_get_and_one_put() -> None:
    d, bunny = driver()
    d.put("t1/src.txt", "copy me")
    bunny.calls.clear()
    d.copy("t1/src.txt", "t1/dst.txt")
    assert [f"{c.method} {c.url.path}" for c in bunny.calls] == [
        "GET /lw-test/t1/",
        "GET /lw-test/t1/src.txt",
        "PUT /lw-test/t1/dst.txt",
    ]
    assert d.get("t1/dst.txt") == b"copy me"
    assert not d.supports("copyServerSide")
    assert not d.supports("presign")


def test_raises_the_status_and_never_the_access_key() -> None:
    bunny = BunnyEmulator(ZONE, "another-password")
    d = BunnyStorageDriver({"zone": ZONE, "accessKey": KEY}, client=bunny.client())
    with pytest.raises(LaunchwrightError) as info:
        d.put("t1/a.txt", "x")
    assert info.value.code == "storage.bunny.request"
    assert info.value.context["status"] == 401
    assert KEY not in str(info.value.context)
    assert KEY not in str(info.value)


def test_refuses_metadata_that_bunny_cannot_keep() -> None:
    d, _ = driver()
    with pytest.raises(LaunchwrightError) as info:
        d.put("t1/a.txt", "x", metadata={"a": "b"})
    assert info.value.code == "storage.option.unsupported"


def test_builds_the_bunny_driver_by_name_in_the_manager() -> None:
    manager = StorageManager(
        {"default": "bunny", "drivers": {"bunny": {"zone": ZONE, "accessKey": KEY}}}
    )
    assert isinstance(manager.driver(), BunnyStorageDriver)

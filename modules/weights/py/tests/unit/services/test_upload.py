"""Write-back through the gpu broker: respx plays the broker and the store."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest
import respx
from launchwright.kernel import LaunchwrightError
from launchwright.weights import BrokerUploader, LockedFile, WeightCache, Weights, WeightSet

DATA = b"0123456789" * 25
SHA = hashlib.sha256(DATA).hexdigest()
FILE = LockedFile("model.bin", len(DATA), SHA)
SET = WeightSet("m", "s", (FILE,))
BROKER = "http://broker.test"
TOKEN = "lwh_test_token_not_real"
PUT_URL = "https://store.test/weights/staging/h1/blob?X-Signature=put-secret"
SOURCE_URL = "https://source.test/model.bin?sig=source-secret"


@pytest.fixture
def mock() -> Iterator[respx.MockRouter]:
    with respx.mock(assert_all_called=False) as router:
        yield router


@pytest.fixture
def blob(tmp_path: Path) -> Path:
    path = tmp_path / "blob"
    path.write_bytes(DATA)
    return path


def uploader() -> BrokerUploader:
    return BrokerUploader(BROKER, TOKEN, http=httpx.Client())


def test_puts_one_blob_with_its_headers_and_commits_it(
    mock: respx.MockRouter, blob: Path
) -> None:
    grant = {"sha256": SHA, "expires_in": 3600, "url": PUT_URL, "headers": {"x-sum": "abc"}}
    upload = mock.post(f"{BROKER}/v1/weights/upload").respond(200, json=grant)
    put = mock.put(PUT_URL).respond(200)
    commit = mock.post(f"{BROKER}/v1/weights/commit").respond(
        200, json={"sha256": SHA, "stored": True}
    )
    assert uploader()(FILE, blob) is True
    assert json.loads(upload.calls.last.request.content) == {"sha256": SHA, "size": len(DATA)}
    assert upload.calls.last.request.headers["authorization"] == f"Bearer {TOKEN}"
    assert put.calls.last.request.content == DATA
    assert put.calls.last.request.headers["x-sum"] == "abc"
    sent = json.loads(commit.calls.last.request.content)
    assert sent == {"sha256": SHA, "size": len(DATA), "upload_id": None}


def test_puts_each_part_of_a_multipart_upload(mock: respx.MockRouter, blob: Path) -> None:
    parts = [f"https://store.test/staging?partNumber={n}&uploadId=u1" for n in (1, 2, 3)]
    grant = {"sha256": SHA, "expires_in": 3600, "parts": parts, "part_bytes": 100,
             "upload_id": "u1"}
    mock.post(f"{BROKER}/v1/weights/upload").respond(200, json=grant)
    routes = [mock.put(url).respond(200) for url in parts]
    commit = mock.post(f"{BROKER}/v1/weights/commit").respond(
        200, json={"sha256": SHA, "stored": True}
    )
    assert uploader()(FILE, blob) is True
    sent = [route.calls.last.request.content for route in routes]
    assert sent == [DATA[:100], DATA[100:200], DATA[200:]]
    assert json.loads(commit.calls.last.request.content)["upload_id"] == "u1"


def test_aborts_the_upload_when_a_part_fails(mock: respx.MockRouter, blob: Path) -> None:
    parts = [f"https://store.test/staging?partNumber={n}&uploadId=u1" for n in (1, 2, 3)]
    grant = {"sha256": SHA, "expires_in": 3600, "parts": parts, "part_bytes": 100,
             "upload_id": "u1"}
    mock.post(f"{BROKER}/v1/weights/upload").respond(200, json=grant)
    mock.put(parts[0]).respond(200)
    mock.put(parts[1]).respond(500)
    abort = mock.post(f"{BROKER}/v1/weights/abort").respond(200, json={"ok": True})
    commit = mock.post(f"{BROKER}/v1/weights/commit").respond(200, json={})
    with pytest.raises(LaunchwrightError) as info:
        uploader()(FILE, blob)
    assert info.value.code == "weights.write_back.put"
    assert json.loads(abort.calls.last.request.content) == {"sha256": SHA, "upload_id": "u1"}
    assert not commit.called


def test_skips_a_blob_that_the_store_holds(mock: respx.MockRouter, blob: Path) -> None:
    mock.post(f"{BROKER}/v1/weights/upload").respond(409, json={"error": "stored"})
    commit = mock.post(f"{BROKER}/v1/weights/commit").respond(200, json={})
    assert uploader()(FILE, blob) is False
    assert not commit.called


@pytest.mark.parametrize(
    ("status", "code"),
    [(401, "weights.broker.denied"), (422, "weights.write_back.refused")],
    ids=["refused token", "refused commit"],
)
def test_raises_when_the_broker_refuses_the_commit(
    mock: respx.MockRouter, blob: Path, status: int, code: str
) -> None:
    grant = {"sha256": SHA, "expires_in": 3600, "url": PUT_URL}
    mock.post(f"{BROKER}/v1/weights/upload").respond(200, json=grant)
    mock.put(PUT_URL).respond(200)
    mock.post(f"{BROKER}/v1/weights/commit").respond(status, json={"error": "x"})
    with pytest.raises(LaunchwrightError) as info:
        uploader()(FILE, blob)
    assert info.value.code == code
    assert TOKEN not in str(info.value)


def test_raises_when_the_store_refuses_the_put(mock: respx.MockRouter, blob: Path) -> None:
    grant = {"sha256": SHA, "expires_in": 3600, "url": PUT_URL}
    mock.post(f"{BROKER}/v1/weights/upload").respond(200, json=grant)
    mock.put(PUT_URL).respond(403)
    with pytest.raises(LaunchwrightError) as info:
        uploader()(FILE, blob)
    assert info.value.code == "weights.write_back.put"
    assert "put-secret" not in str(info.value)


def test_a_fetch_from_a_url_writes_back_through_the_broker(
    mock: respx.MockRouter, tmp_path: Path
) -> None:
    mock.get(SOURCE_URL).respond(200, content=DATA)
    written: list[str] = []

    def write_back(file: LockedFile, blob: Path) -> bool:
        written.append(hashlib.sha256(blob.read_bytes()).hexdigest())
        return True

    weights = Weights(WeightCache(tmp_path / "cache"), http=httpx.Client())
    fetched = weights.fetch_file(SET, FILE, lambda _s, _f: SOURCE_URL, write_back)
    assert (fetched.source, fetched.written_back) == ("url", True)
    assert written == [SHA]


def test_a_failed_write_back_keeps_the_verified_blob(
    mock: respx.MockRouter, tmp_path: Path
) -> None:
    mock.get(SOURCE_URL).respond(200, content=DATA)
    mock.post(f"{BROKER}/v1/weights/upload").respond(500)
    weights = Weights(WeightCache(tmp_path / "cache"), http=httpx.Client())
    fetched = weights.fetch_file(SET, FILE, lambda _s, _f: SOURCE_URL, uploader())
    assert fetched.written_back is False
    assert fetched.write_back_error == "weights.write_back.refused"
    assert fetched.blob.read_bytes() == DATA


def test_names_a_blob_above_the_upload_limit_of_the_broker(
    mock: respx.MockRouter, blob: Path
) -> None:
    mock.post(f"{BROKER}/v1/weights/upload").respond(413, json={"error": "too large"})
    commit = mock.post(f"{BROKER}/v1/weights/commit").respond(200, json={})
    with pytest.raises(LaunchwrightError) as info:
        uploader()(FILE, blob)
    assert info.value.code == "weights.write_back.too_large"
    assert not commit.called


def test_a_blob_above_the_upload_limit_still_reaches_the_host(
    mock: respx.MockRouter, tmp_path: Path
) -> None:
    mock.get(SOURCE_URL).respond(200, content=DATA)
    mock.post(f"{BROKER}/v1/weights/upload").respond(413, json={"error": "too large"})
    weights = Weights(WeightCache(tmp_path / "cache"), http=httpx.Client())
    fetched = weights.fetch_file(SET, FILE, lambda _s, _f: SOURCE_URL, uploader())
    assert fetched.written_back is False
    assert fetched.write_back_error == "weights.write_back.too_large"
    assert fetched.blob.read_bytes() == DATA

"""Weight write-back through the broker: upload URLs, multipart, and the commit check."""

from __future__ import annotations

import hashlib
from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
from launchwright.gpu.broker import UploadLimits

from ....support.broker import Rig, open_rig

BLOB = b"weights of the model " * 10
SHA = hashlib.sha256(BLOB).hexdigest()
BODY = {"sha256": SHA, "size": len(BLOB)}


@pytest.fixture
async def rig() -> AsyncIterator[Rig]:
    async with open_rig() as opened:
        yield opened


def staging(rig: Rig, sha256: str = SHA) -> str:
    return f"weights/staging/{rig.host.id}/{sha256}"


def mark(rig: Rig) -> str:
    return f"weights/uploads/{rig.host.id}/{SHA}.json"


def open_uploads(rig: Rig) -> list[str]:
    return [found.key for found in rig.storage.uploads.values()]


async def grant_parts(rig: Rig) -> dict[str, Any]:
    rig.broker.upload_limits = UploadLimits(multipart_bytes=64, part_bytes=100)
    status, grant = await post(rig, "upload", BODY)
    assert status == 200
    return grant


def put_parts(rig: Rig, upload_id: str, blob: bytes = BLOB) -> None:
    for number in (1, 2, 3):
        chunk = blob[(number - 1) * 100 : number * 100]
        rig.storage.upload_part(staging(rig), upload_id, number, chunk)


async def post(rig: Rig, step: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    reply = await rig.http.post(f"/v1/weights/{step}", json=body, headers=rig.auth())
    return reply.status_code, reply.json()


async def test_commits_a_blob_from_one_put_signed_to_its_sha256(rig: Rig) -> None:
    status, grant = await post(rig, "upload", BODY)
    assert status == 200
    assert f"X-Fake-Sha256={SHA}" in grant["url"]
    assert "x-amz-checksum-sha256" in grant["headers"]
    assert grant["parts"] == []
    rig.storage.put(staging(rig), BLOB)
    assert await post(rig, "commit", BODY) == (200, {"sha256": SHA, "stored": True})
    assert rig.storage.get(f"weights/sha256/{SHA}") == BLOB
    assert rig.storage.head(staging(rig)) is None


async def test_refuses_an_upload_of_a_blob_the_store_holds(rig: Rig) -> None:
    rig.storage.put(f"weights/sha256/{SHA}", BLOB)
    status, body = await post(rig, "upload", BODY)
    assert (status, body) == (409, {"error": "gpu.broker.weight_stored"})


@pytest.mark.parametrize(
    "staged",
    [BLOB[:-1] + b"X", BLOB[:-1], None],
    ids=["other bytes", "other size", "nothing"],
)
async def test_refuses_a_commit_whose_blob_differs(rig: Rig, staged: bytes | None) -> None:
    await post(rig, "upload", BODY)
    if staged is not None:
        rig.storage.put(staging(rig), staged)
    status, body = await post(rig, "commit", BODY)
    assert (status, body) == (422, {"error": "gpu.broker.weight_upload"})
    assert rig.storage.head(f"weights/sha256/{SHA}") is None
    assert rig.storage.head(staging(rig)) is None


async def test_commits_a_large_blob_from_its_parts(rig: Rig) -> None:
    rig.broker.upload_limits = UploadLimits(multipart_bytes=64, part_bytes=100)
    status, grant = await post(rig, "upload", BODY)
    assert status == 200
    assert grant["part_bytes"] == 100
    assert len(grant["parts"]) == 3
    numbers = [parse_qs(urlsplit(url).query)["partNumber"] for url in grant["parts"]]
    assert numbers == [["1"], ["2"], ["3"]]
    again = await post(rig, "upload", {**BODY, "upload_id": grant["upload_id"]})
    assert again[1]["upload_id"] == grant["upload_id"]
    for number in (1, 2, 3):
        chunk = BLOB[(number - 1) * 100 : number * 100]
        rig.storage.upload_part(staging(rig), grant["upload_id"], number, chunk)
    commit = {**BODY, "upload_id": grant["upload_id"]}
    assert await post(rig, "commit", commit) == (200, {"sha256": SHA, "stored": True})
    assert rig.storage.get(f"weights/sha256/{SHA}") == BLOB


async def test_refuses_a_commit_of_an_unknown_upload(rig: Rig) -> None:
    status, body = await post(rig, "commit", {**BODY, "upload_id": "upload-404"})
    assert (status, body) == (422, {"error": "gpu.broker.weight_upload"})


async def test_refuses_an_upload_of_a_blob_outside_the_lock(rig: Rig) -> None:
    rig.broker.weight_digests = frozenset({"0" * 64})
    assert (await post(rig, "upload", BODY))[0] == 404
    assert (await post(rig, "commit", BODY))[0] == 404


async def test_refuses_an_upload_without_a_token(rig: Rig) -> None:
    reply = await rig.http.post("/v1/weights/upload", json=BODY)
    assert reply.status_code == 401


async def test_stores_a_large_blob_without_a_single_copy(
    rig: Rig, monkeypatch: pytest.MonkeyPatch
) -> None:
    def single_copy(source: str, target: str) -> None:
        raise AssertionError("S3 refuses a CopyObject above 5 GB")

    monkeypatch.setattr(rig.storage, "copy", single_copy)
    grant = await grant_parts(rig)
    assert rig.storage.head(mark(rig)) is not None
    put_parts(rig, grant["upload_id"])
    commit = {**BODY, "upload_id": grant["upload_id"]}
    assert await post(rig, "commit", commit) == (200, {"sha256": SHA, "stored": True})
    assert rig.storage.get(f"weights/sha256/{SHA}") == BLOB
    assert open_uploads(rig) == []
    assert rig.storage.head(mark(rig)) is None
    assert rig.storage.head(staging(rig)) is None


async def test_refuses_a_large_commit_whose_parts_differ_and_keeps_no_upload(rig: Rig) -> None:
    grant = await grant_parts(rig)
    put_parts(rig, grant["upload_id"], BLOB[:-1] + b"X")
    commit = {**BODY, "upload_id": grant["upload_id"]}
    assert await post(rig, "commit", commit) == (422, {"error": "gpu.broker.weight_upload"})
    assert rig.storage.head(f"weights/sha256/{SHA}") is None
    assert rig.storage.head(staging(rig)) is None
    assert open_uploads(rig) == []


async def test_aborts_the_upload_of_a_commit_with_no_part(rig: Rig) -> None:
    grant = await grant_parts(rig)
    commit = {**BODY, "upload_id": grant["upload_id"]}
    assert await post(rig, "commit", commit) == (422, {"error": "gpu.broker.weight_upload"})
    assert open_uploads(rig) == []
    assert rig.storage.head(mark(rig)) is None


async def test_aborts_an_upload_that_the_host_cannot_finish(rig: Rig) -> None:
    grant = await grant_parts(rig)
    rig.storage.upload_part(staging(rig), grant["upload_id"], 1, BLOB[:100])
    body = {"sha256": SHA, "upload_id": grant["upload_id"]}
    assert await post(rig, "abort", body) == (200, {"ok": True})
    assert open_uploads(rig) == []
    assert rig.storage.head(mark(rig)) is None


async def test_aborts_the_open_upload_of_a_blob_on_a_new_grant(rig: Rig) -> None:
    await grant_parts(rig)
    await grant_parts(rig)
    assert open_uploads(rig) == [staging(rig)]
    status, body = await post(rig, "upload", {**BODY, "upload_id": "upload-9"})
    assert (status, body) == (422, {"error": "gpu.broker.weight_upload"})


async def test_aborts_a_stale_upload_of_another_blob_on_a_grant(rig: Rig) -> None:
    await grant_parts(rig)
    later = rig.broker.clock() + timedelta(days=2)
    rig.broker.clock = lambda: later
    other = b"other weights " * 10
    other_sha = hashlib.sha256(other).hexdigest()
    status, _ = await post(rig, "upload", {"sha256": other_sha, "size": len(other)})
    assert status == 200
    assert open_uploads(rig) == [staging(rig, other_sha)]
    assert rig.storage.head(mark(rig)) is None


def limit_uploads(rig: Rig, max_bytes: int) -> None:
    settings = rig.broker.settings
    weights = settings.weights.model_copy(update={"upload_max_bytes": max_bytes})
    rig.broker.settings = settings.model_copy(update={"weights": weights})


async def test_refuses_a_blob_above_the_upload_limit_with_no_store_call(
    rig: Rig, monkeypatch: pytest.MonkeyPatch
) -> None:
    limit_uploads(rig, len(BLOB) - 1)
    heads: list[str] = []
    monkeypatch.setattr(rig.storage, "head", lambda key: heads.append(key))
    assert await post(rig, "upload", BODY) == (413, {"error": "gpu.broker.weight_too_large"})
    assert heads == []
    assert open_uploads(rig) == []


async def test_grants_a_blob_of_exactly_the_upload_limit(rig: Rig) -> None:
    limit_uploads(rig, len(BLOB))
    status, grant = await post(rig, "upload", BODY)
    assert status == 200
    assert grant["url"]


async def test_refuses_the_next_grant_of_a_multipart_upload_above_the_limit(rig: Rig) -> None:
    grant = await grant_parts(rig)
    limit_uploads(rig, len(BLOB) - 1)
    status, reply = await post(rig, "upload", {**BODY, "upload_id": grant["upload_id"]})
    assert (status, reply["error"]) == (413, "gpu.broker.weight_too_large")

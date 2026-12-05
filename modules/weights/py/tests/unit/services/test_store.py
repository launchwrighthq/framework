import fcntl
import hashlib
import threading
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest
import respx
from launchwright.kernel import LaunchwrightError
from launchwright.storage import FakeStorageDriver, StorageManager
from launchwright.weights import (
    LockedFile,
    Mirror,
    PartialBlob,
    Status,
    UrlSigner,
    WeightCache,
    Weights,
    WeightSet,
)

DATA = b"0123456789" * 1000
SHA = hashlib.sha256(DATA).hexdigest()
OTHER = b"x" * len(DATA)
SMALL = b"tokenizer"
SMALL_SHA = hashlib.sha256(SMALL).hexdigest()
URL = "https://broker.invalid/blob?sig=secret-signature"
URL2 = "https://broker.invalid/blob?sig=fresh-signature"

FILE = LockedFile("sub/model.bin", len(DATA), SHA)
SMALL_FILE = LockedFile("tokenizer.json", len(SMALL), SMALL_SHA)
SET = WeightSet("demo", "https://example.invalid/demo", (SMALL_FILE, FILE))


@pytest.fixture
def mock() -> Iterator[respx.MockRouter]:
    with respx.mock(assert_all_called=False) as router:
        yield router


def fake_storage() -> StorageManager:
    return StorageManager({"default": "fake"})


def fake_driver(storage: StorageManager) -> FakeStorageDriver:
    driver = storage.driver()
    assert isinstance(driver, FakeStorageDriver)
    return driver


def make(
    tmp_path: Path, mirror: Mirror | None = None, *, rehash: bool = True, refreshes: int = 2
) -> Weights:
    return Weights(
        WeightCache(tmp_path / "cache"),
        mirror=mirror,
        http=httpx.Client(),
        rehash=rehash,
        refreshes=refreshes,
    )


def signer_for(urls: dict[str, str]) -> UrlSigner:
    def sign(_set: WeightSet, file: LockedFile) -> str | None:
        return urls.get(file.sha256)

    return sign


SIGNER = signer_for({SHA: URL, SMALL_SHA: "https://broker.invalid/small"})


def test_fetch_from_a_url_writes_the_blob_then_the_marker(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    mock.get(URL).respond(200, content=DATA)
    weights = make(tmp_path)
    fetched = weights.fetch_file(SET, FILE, SIGNER)
    cache = weights.cache
    assert fetched.source == "url"
    assert fetched.blob == cache.blob(SHA)
    assert cache.blob(SHA).read_bytes() == DATA
    assert cache.marker(SHA).read_text().strip() == SHA
    assert not cache.partial(SHA).exists()

    again = weights.fetch_file(SET, FILE, SIGNER)
    assert again.source == "cache"
    assert mock.calls.call_count == 1


def test_ensure_builds_the_set_folder_of_symlinks(tmp_path: Path, mock: respx.MockRouter) -> None:
    mock.get(URL).respond(200, content=DATA)
    mock.get("https://broker.invalid/small").respond(200, content=SMALL)
    weights = make(tmp_path)
    ensured = weights.ensure(SET, SIGNER)
    assert ensured.folder == weights.cache.set_folder(SET)
    assert (ensured.folder / "sub" / "model.bin").read_bytes() == DATA
    assert (ensured.folder / "sub" / "model.bin").is_symlink()
    assert (ensured.folder / "tokenizer.json").read_bytes() == SMALL
    assert (ensured.folder / ".verified").read_text().strip() == SET.digest
    assert weights.ensure(SET, SIGNER).folder == ensured.folder


def test_a_url_with_other_bytes_is_deleted_and_raises_mismatch(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    mock.get(URL).respond(200, content=OTHER)
    weights = make(tmp_path)
    with pytest.raises(LaunchwrightError) as info:
        weights.fetch_file(SET, FILE, SIGNER)
    error = info.value
    assert error.code == "weights.digest.mismatch"
    assert error.context["source"] == "url"
    assert error.context["actual_sha256"] == hashlib.sha256(OTHER).hexdigest()
    assert "secret-signature" not in str(error)
    assert "secret-signature" not in str(error.context)
    cache = weights.cache
    assert not cache.blob(SHA).exists()
    assert not cache.marker(SHA).exists()
    assert not cache.partial(SHA).exists()


def test_a_url_that_sends_too_many_bytes_is_refused(tmp_path: Path, mock: respx.MockRouter) -> None:
    mock.get(URL).respond(200, content=DATA + b"extra")
    weights = make(tmp_path)
    with pytest.raises(LaunchwrightError) as info:
        weights.fetch_file(SET, FILE, SIGNER)
    assert info.value.code == "weights.digest.mismatch"
    assert not weights.cache.partial(SHA).exists()


def test_a_partial_download_resumes_with_a_range_request(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    weights = make(tmp_path)
    partial = weights.cache.partial(SHA)
    partial.parent.mkdir(parents=True)
    partial.write_bytes(DATA[:4000])
    route = mock.get(URL).respond(
        206,
        content=DATA[4000:],
        headers={"Content-Range": f"bytes 4000-{len(DATA) - 1}/{len(DATA)}"},
    )
    fetched = weights.fetch_file(SET, FILE, SIGNER)
    assert fetched.source == "url"
    assert route.calls.last.request.headers["Range"] == "bytes=4000-"
    assert weights.cache.blob(SHA).read_bytes() == DATA


def test_a_server_that_ignores_the_range_starts_again(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    weights = make(tmp_path)
    partial = weights.cache.partial(SHA)
    partial.parent.mkdir(parents=True)
    partial.write_bytes(b"garbage!")
    mock.get(URL).respond(200, content=DATA)
    assert weights.fetch_file(SET, FILE, SIGNER).source == "url"
    assert weights.cache.blob(SHA).read_bytes() == DATA


def test_a_lapsed_url_is_signed_again_and_the_transfer_resumes(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    urls = iter([URL, URL2])
    signed: list[str] = []

    def sign(_set: WeightSet, _file: LockedFile) -> str | None:
        signed.append(next(urls))
        return signed[-1]

    mock.get(URL).respond(403)
    mock.get(URL2).respond(200, content=DATA)
    weights = make(tmp_path)
    assert weights.fetch_file(SET, FILE, sign).source == "url"
    assert signed == [URL, URL2]


def test_a_broken_transfer_resumes_from_the_bytes_it_kept(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    def first(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, stream=Broken(DATA[:3000]))

    def second(request: httpx.Request) -> httpx.Response:
        assert request.headers["Range"] == "bytes=3000-"
        return httpx.Response(
            206, content=DATA[3000:], headers={"Content-Range": f"bytes 3000-/{len(DATA)}"}
        )

    mock.get(URL).mock(side_effect=[first, second])
    weights = make(tmp_path)
    assert weights.fetch_file(SET, FILE, SIGNER).source == "url"
    assert weights.cache.blob(SHA).read_bytes() == DATA


class Broken(httpx.SyncByteStream):
    def __init__(self, head: bytes) -> None:
        self.head = head

    def __iter__(self) -> Iterator[bytes]:
        yield self.head
        raise httpx.ReadError("connection reset")


def test_refreshes_are_limited(tmp_path: Path, mock: respx.MockRouter) -> None:
    route = mock.get(URL).respond(410)
    weights = make(tmp_path, refreshes=1)
    with pytest.raises(LaunchwrightError) as info:
        weights.fetch_file(SET, FILE, SIGNER)
    assert info.value.code == "weights.fetch.failed"
    assert info.value.context["tried"] == ["url"]
    assert route.call_count == 2


def test_no_source_raises_fetch_failed(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        make(tmp_path).fetch_file(SET, FILE)
    assert info.value.code == "weights.fetch.failed"


def test_a_url_fetch_writes_the_blob_back_to_the_mirror(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    mock.get(URL).respond(200, content=DATA)
    storage = fake_storage()
    mirror = Mirror(storage, prefix="models")
    fetched = make(tmp_path, mirror).fetch_file(SET, FILE, SIGNER)
    assert fetched.written_back
    stored = fake_driver(storage).objects[f"models/sha256/{SHA}"]
    assert stored.data == DATA
    assert stored.metadata == {"sha256": SHA}


def test_write_back_skips_a_blob_the_mirror_holds(tmp_path: Path, mock: respx.MockRouter) -> None:
    mock.get(URL).respond(200, content=DATA)
    storage = fake_storage()
    fake_driver(storage).put(f"weights/sha256/{SHA}", DATA)
    fetched = make(tmp_path, Mirror(storage)).fetch_file(SET, FILE, SIGNER)
    assert fetched.source == "url"
    assert not fetched.written_back


def test_write_back_off_writes_nothing(tmp_path: Path, mock: respx.MockRouter) -> None:
    mock.get(URL).respond(200, content=DATA)
    storage = fake_storage()
    fetched = make(tmp_path, Mirror(storage, write_back=False)).fetch_file(SET, FILE, SIGNER)
    assert not fetched.written_back
    assert fake_driver(storage).objects == {}


def test_a_failed_write_back_keeps_the_verified_blob(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    mock.get(URL).respond(200, content=DATA)
    storage = StorageManager({"default": "local", "drivers": {"local": {"root": str(tmp_path)}}})
    (tmp_path / "weights").write_text("a file where the mirror needs a folder")
    weights = make(tmp_path, Mirror(storage))
    fetched = weights.fetch_file(SET, FILE, SIGNER)
    assert fetched.source == "url"
    assert not fetched.written_back
    assert fetched.write_back_error is not None
    assert weights.cache.marker(SHA).exists()


def test_a_bad_url_falls_back_to_the_mirror(tmp_path: Path, mock: respx.MockRouter) -> None:
    mock.get(URL).respond(200, content=OTHER)
    storage = fake_storage()
    fake_driver(storage).put(f"weights/sha256/{SHA}", DATA)
    weights = make(tmp_path, Mirror(storage))
    fetched = weights.fetch_file(SET, FILE, SIGNER)
    assert fetched.source == "mirror"
    assert weights.cache.blob(SHA).read_bytes() == DATA


def test_the_local_mirror_serves_a_host_with_no_url(tmp_path: Path) -> None:
    storage = StorageManager({"default": "local", "drivers": {"local": {"root": str(tmp_path)}}})
    storage.driver().put(f"weights/sha256/{SHA}", DATA)
    weights = make(tmp_path, Mirror(storage))
    assert weights.fetch_file(SET, FILE).source == "mirror"
    assert weights.cache.marker(SHA).exists()


def test_the_local_mirror_streams_the_blob_in_chunks_and_never_reads_it_whole(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    storage = StorageManager({"default": "local", "drivers": {"local": {"root": str(tmp_path)}}})
    driver = storage.driver()
    driver.put(f"weights/sha256/{SHA}", DATA)
    assert driver.supports("stream")

    def whole(key: str) -> bytes | None:
        raise AssertionError(f"get({key}) reads the whole blob")

    monkeypatch.setattr(driver, "get", whole)
    writes: list[int] = []
    original = PartialBlob.write

    def write(self: PartialBlob, chunk: bytes) -> bool:
        writes.append(len(chunk))
        return original(self, chunk)

    monkeypatch.setattr(PartialBlob, "write", write)
    weights = make(tmp_path, Mirror(storage, chunk_size=4096))
    assert weights.fetch_file(SET, FILE).source == "mirror"
    assert writes == [4096, 4096, len(DATA) - 8192]
    assert weights.cache.blob(SHA).read_bytes() == DATA


def test_a_streamed_mirror_blob_past_the_locked_size_stops_and_raises_mismatch(
    tmp_path: Path,
) -> None:
    storage = StorageManager({"default": "local", "drivers": {"local": {"root": str(tmp_path)}}})
    storage.driver().put(f"weights/sha256/{SHA}", DATA + b"tail")
    weights = make(tmp_path, Mirror(storage, chunk_size=4096))
    with pytest.raises(LaunchwrightError) as info:
        weights.fetch_file(SET, FILE)
    assert info.value.code == "weights.digest.mismatch"
    assert info.value.context["source"] == "mirror:local"
    assert not weights.cache.partial(SHA).exists()


def test_a_mirror_with_other_bytes_raises_mismatch(tmp_path: Path) -> None:
    storage = fake_storage()
    fake_driver(storage).put(f"weights/sha256/{SHA}", OTHER)
    weights = make(tmp_path, Mirror(storage))
    with pytest.raises(LaunchwrightError) as info:
        weights.fetch_file(SET, FILE)
    assert info.value.code == "weights.digest.mismatch"
    assert info.value.context["source"] == "mirror:fake"
    assert not weights.cache.blob(SHA).exists()
    assert not weights.cache.partial(SHA).exists()


def test_the_mirror_streams_a_presigned_get(tmp_path: Path, mock: respx.MockRouter) -> None:
    storage = fake_storage()
    fake_driver(storage).put(f"weights/sha256/{SHA}", DATA)
    route = mock.get(url__startswith=f"https://fake-storage.invalid/weights/sha256/{SHA}")
    route.respond(200, content=DATA)
    weights = make(tmp_path, Mirror(storage, presign=True))
    assert weights.fetch_file(SET, FILE).source == "mirror"
    assert route.call_count == 1


def test_a_mirror_without_the_blob_fails(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        make(tmp_path, Mirror(fake_storage(), presign=True)).fetch_file(SET, FILE)
    assert info.value.code == "weights.fetch.failed"
    assert info.value.context["tried"] == []


def test_a_cached_blob_with_flipped_bytes_is_deleted_and_fetched_again(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    mock.get(URL).respond(200, content=DATA)
    weights = make(tmp_path)
    weights.fetch_file(SET, FILE, SIGNER)
    blob = weights.cache.blob(SHA)
    blob.write_bytes(OTHER)
    assert weights.fetch_file(SET, FILE, SIGNER).source == "url"
    assert blob.read_bytes() == DATA


def test_without_rehash_the_marker_and_size_are_trusted(
    tmp_path: Path, mock: respx.MockRouter
) -> None:
    mock.get(URL).respond(200, content=DATA)
    weights = make(tmp_path, rehash=False)
    weights.fetch_file(SET, FILE, SIGNER)
    weights.cache.blob(SHA).write_bytes(OTHER)
    assert weights.fetch_file(SET, FILE, SIGNER).source == "cache"
    report = weights.verify([SET])
    assert [(r.path, r.status) for r in report] == [
        ("tokenizer.json", Status.MISSING),
        ("sub/model.bin", Status.MISMATCH),
    ]
    assert not weights.cache.blob(SHA).exists()
    assert not weights.cache.marker(SHA).exists()


def test_a_blob_without_a_marker_is_hashed_and_marked(tmp_path: Path) -> None:
    cache = WeightCache(tmp_path)
    cache.blob(SHA).parent.mkdir(parents=True)
    cache.blob(SHA).write_bytes(DATA)
    assert cache.check(FILE, rehash=False) is Status.OK
    assert cache.marker(SHA).read_text().strip() == SHA
    cache.blob(SHA).write_bytes(DATA[:10])
    assert cache.check(FILE, rehash=False) is Status.MISMATCH
    assert not cache.blob(SHA).exists()
    assert not cache.marker(SHA).exists()


def test_concurrent_fetches_of_one_blob_download_once(
    tmp_path: Path, mock: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    real_flock = fcntl.flock
    waiting = {"count": 0}
    all_at_the_lock = threading.Event()
    count_lock = threading.Lock()

    def counted_flock(fd: int, operation: int) -> None:
        if operation == fcntl.LOCK_EX:
            with count_lock:
                waiting["count"] += 1
                if waiting["count"] == 3:
                    all_at_the_lock.set()
        real_flock(fd, operation)

    monkeypatch.setattr(fcntl, "flock", counted_flock)

    def slow(request: httpx.Request) -> httpx.Response:
        # The first fetch holds the flock here until the two others wait on it.
        assert all_at_the_lock.wait(timeout=30), "the other fetches never reached the flock"
        return httpx.Response(200, content=DATA)

    route = mock.get(URL).mock(side_effect=slow)
    sources: list[str] = []
    errors: list[BaseException] = []

    def run() -> None:
        weights = make(tmp_path)
        try:
            sources.append(weights.fetch_file(SET, FILE, SIGNER).source)
        except LaunchwrightError as error:
            errors.append(error)

    threads = [threading.Thread(target=run) for _ in range(3)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []
    assert sorted(sources) == ["cache", "cache", "url"]
    assert route.call_count == 1


def test_the_cache_refuses_a_name_that_leaves_its_folder(tmp_path: Path) -> None:
    cache = WeightCache(tmp_path)
    with pytest.raises(LaunchwrightError) as blob:
        cache.blob("../../etc/passwd")
    assert blob.value.code == "weights.sha256.invalid"
    with pytest.raises(LaunchwrightError) as trailing:
        cache.blob(SHA + "\n")
    assert trailing.value.code == "weights.sha256.invalid"
    with pytest.raises(LaunchwrightError) as name:
        cache.set_folder(WeightSet("../up", "s", (FILE,)))
    assert name.value.code == "weights.set.invalid"

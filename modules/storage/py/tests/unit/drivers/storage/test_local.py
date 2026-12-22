import json
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from launchwright.kernel import LaunchwrightError
from launchwright.storage import LocalStorageDriver


def code_of(run: Callable[[], object]) -> str | None:
    try:
        run()
    except LaunchwrightError as e:
        return e.code
    return None


def test_refuses_a_key_in_the_folders_of_the_driver(tmp_path: Path) -> None:
    d = LocalStorageDriver({"root": str(tmp_path)})
    assert code_of(lambda: d.put(".lw-meta/a.txt", "x")) == "storage.key.invalid"
    assert code_of(lambda: d.get(".lw-tmp/a.txt")) == "storage.key.invalid"
    d.put("t1/a.txt", "x")
    assert code_of(lambda: d.copy("t1/a.txt", ".lw-meta/t1/a.txt.json")) == "storage.key.invalid"


def test_lists_a_dot_key_and_never_the_files_of_its_own_folders(tmp_path: Path) -> None:
    d = LocalStorageDriver({"root": str(tmp_path)})
    d.put(".well-known/a.txt", "x", metadata={"owner": "a"})
    d.put("t1/.lw-meta/b.txt", "y")
    assert sorted(o.key for o in d.list("")) == [".well-known/a.txt", "t1/.lw-meta/b.txt"]
    assert list(d.list(".lw")) == []
    assert list(d.list(".lw-meta/")) == []


def test_streams_in_chunks_of_stream_chunk_bytes_when_the_caller_gives_none(
    tmp_path: Path,
) -> None:
    d = LocalStorageDriver({"root": str(tmp_path), "streamChunkBytes": 100})
    d.put("t1/big.bin", bytes(250))
    stream = d.get_stream("t1/big.bin")
    assert stream is not None
    with stream:
        assert [len(c) for c in stream] == [100, 100, 50]


def test_copies_into_a_new_file_so_an_open_reader_of_the_target_keeps_the_old_bytes(
    tmp_path: Path,
) -> None:
    d = LocalStorageDriver({"root": str(tmp_path)})
    d.put("t1/src.txt", "new bytes")
    d.put("t1/dst.txt", "old bytes")
    with d.path("t1/dst.txt").open("rb") as reader:
        d.copy("t1/src.txt", "t1/dst.txt")
        assert reader.read() == b"old bytes"
    assert d.get("t1/dst.txt") == b"new bytes"
    assert code_of(lambda: d.copy("t1/none.txt", "t1/dst.txt")) == "storage.not_found"
    assert list((tmp_path / ".lw-tmp").iterdir()) == []


def test_gives_an_etag_that_stays_for_one_object_and_changes_with_its_bytes(
    tmp_path: Path,
) -> None:
    d = LocalStorageDriver({"root": str(tmp_path)})
    d.put("t1/a.txt", "one")
    first, again = d.head("t1/a.txt"), d.head("t1/a.txt")
    assert first is not None
    assert again is not None
    modified = d.path("t1/a.txt").stat().st_mtime_ns
    assert (first.etag, again.etag) == (f"{modified:x}-3", first.etag)
    d.put("t1/a.txt", "three")
    changed = d.head("t1/a.txt")
    assert changed is not None
    assert str(changed.etag).endswith("-5")


def test_removes_the_folders_that_a_delete_by_prefix_emptied(tmp_path: Path) -> None:
    d = LocalStorageDriver({"root": str(tmp_path)})
    for key in ("t1/x/1.txt", "t1/x/2/3.txt", "t2/y/4.txt", "t2/z/5.txt"):
        d.put(key, "v", metadata={"owner": "a"})
    assert (d.delete_prefix("t1/x/"), d.delete_prefix("t2/y/")) == (2, 1)
    assert sorted(p.name for p in tmp_path.iterdir()) == [".lw-meta", ".lw-tmp", "t2"]
    assert [p.name for p in (tmp_path / "t2").iterdir()] == ["z"]
    assert [p.name for p in (tmp_path / ".lw-meta").iterdir()] == ["t2"]


def test_writes_the_metadata_as_a_new_file_so_an_open_reader_keeps_the_old_one(
    tmp_path: Path,
) -> None:
    d = LocalStorageDriver({"root": str(tmp_path)})
    d.put("t1/a.txt", "x", metadata={"owner": "a"})
    with (tmp_path / ".lw-meta" / "t1" / "a.txt.json").open() as reader:
        d.put("t1/a.txt", "x", metadata={"owner": "b"})
        assert json.load(reader) == {"metadata": {"owner": "a"}}
    info = d.head("t1/a.txt")
    assert info is not None
    assert info.metadata == {"owner": "b"}
    assert list((tmp_path / ".lw-tmp").iterdir()) == []


def test_stores_an_object_while_a_delete_by_prefix_removes_its_folder(tmp_path: Path) -> None:
    d = LocalStorageDriver({"root": str(tmp_path)})
    with ThreadPoolExecutor(2) as pool:
        for _ in range(50):
            d.put("t1/x/old.txt", "v")
            deleted = pool.submit(d.delete_prefix, "t1/")
            stored = pool.submit(d.put, "t1/x/new.txt", "v", metadata={"owner": "a"})
            deleted.result()
            stored.result()
    d.put("t1/x/last.txt", "v")
    assert d.get("t1/x/last.txt") == b"v"

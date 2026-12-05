from collections.abc import Callable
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

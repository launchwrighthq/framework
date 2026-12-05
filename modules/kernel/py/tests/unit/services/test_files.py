import hashlib
from pathlib import Path

import pytest
from launchwright.kernel import hash_file


@pytest.mark.parametrize("size", [0, 7, 3 * (1 << 20) + 5])
def test_hash_file_gives_the_sha256_hex_digest_of_the_content(tmp_path: Path, size: int) -> None:
    data = bytes(i % 251 for i in range(size))
    path = tmp_path / "blob.bin"
    path.write_bytes(data)
    assert hash_file(path) == hashlib.sha256(data).hexdigest()


def test_hash_file_takes_a_path_as_text(tmp_path: Path) -> None:
    path = tmp_path / "note.txt"
    path.write_bytes(b"launchwright")
    assert hash_file(str(path)) == hashlib.sha256(b"launchwright").hexdigest()


def test_hash_file_raises_for_a_missing_file(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        hash_file(tmp_path / "absent.bin")

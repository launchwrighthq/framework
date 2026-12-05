import hashlib
from pathlib import Path

from launchwright.db import migration_checksum, read_migrations


def test_reads_the_sql_files_in_name_order_with_their_text_unchanged(tmp_path: Path) -> None:
    (tmp_path / "0002_b.sql").write_bytes(b"select 2;\r\n")
    (tmp_path / "0001_a.sql").write_bytes(b"select 1;\n")
    (tmp_path / "notes.txt").write_bytes(b"not a migration")
    files = read_migrations(tmp_path)
    assert [(f.name, f.text) for f in files] == [
        ("0001_a.sql", "select 1;\n"),
        ("0002_b.sql", "select 2;\r\n"),
    ]
    assert files[1].checksum == hashlib.sha256(b"select 2;\r\n").hexdigest()


def test_gives_no_files_for_a_missing_folder(tmp_path: Path) -> None:
    assert read_migrations(tmp_path / "missing") == []


def test_hashes_a_bad_utf8_byte_as_the_replacement_character_as_node_reads_it() -> None:
    assert migration_checksum(b"a\xffb") == hashlib.sha256("a�b".encode()).hexdigest()

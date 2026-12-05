import hashlib
from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lab.services.data_run import data_language, file_reader, load_input

from ...support.lab_project import write_files

STORED = b'[{"id": 1}]'


def test_parses_json_and_jsonl_files_and_keeps_csv_as_text(tmp_path: Path) -> None:
    write_files(
        tmp_path,
        {
            "input/a.json": {"n": 1},
            "input/b.jsonl": '{"x":1}\n{"x":2}\n',
            "input/c.csv": "x,y\n1,2\n",
        },
    )
    assert load_input(tmp_path) == {
        "a.json": {"n": 1},
        "b.jsonl": [{"x": 1}, {"x": 2}],
        "c.csv": "x,y\n1,2\n",
    }


def test_reads_stored_input_through_the_reader_and_checks_its_sha256(tmp_path: Path) -> None:
    write_files(
        tmp_path,
        {"input.json": {"e.json": {"key": "k", "sha256": hashlib.sha256(STORED).hexdigest()}}},
    )
    assert load_input(tmp_path, lambda key: STORED) == {"e.json": [{"id": 1}]}
    with pytest.raises(LaunchwrightError) as info:
        load_input(tmp_path, lambda key: b"[]")
    assert info.value.code == "lab.input.hash"


def test_refuses_a_storage_key_that_the_input_files_lack(tmp_path: Path) -> None:
    write_files(
        tmp_path,
        {"input.json": {"e.json": {"key": "k", "sha256": hashlib.sha256(STORED).hexdigest()}}},
    )
    with pytest.raises(LaunchwrightError) as info:
        load_input(tmp_path, file_reader({"other": str(tmp_path / "other")}))
    assert info.value.code == "lab.input.reader"


def test_refuses_variants_that_mix_mts_and_py(tmp_path: Path) -> None:
    write_files(tmp_path, {"variants/current.mts": "", "variants/a.py": ""})
    with pytest.raises(LaunchwrightError) as info:
        data_language(tmp_path, ["current", "a"])
    assert info.value.code == "lab.data.mixed"

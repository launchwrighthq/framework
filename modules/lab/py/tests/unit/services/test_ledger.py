from datetime import UTC, datetime
from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lab.services.ledger import hash_inputs, open_run, request_stop

from ...support.lab_project import COMMIT, write_files

AT = datetime(2026, 11, 24, 15, 30, 5, tzinfo=UTC)


def experiment(root: Path) -> Path:
    write_files(
        root,
        {
            "lab/rank/meta.json": {},
            "lab/rank/input/events.jsonl": '{"a":1}\n',
            "lab/rank/variants/a.py": "x = 1\n",
            "lab/rank/variants/__pycache__/a.cpython-312.pyc": "cache",
            "lab/rank/input/.hidden": "x",
        },
    )
    return root / "lab/rank"


def test_hashes_input_and_variant_files_and_skips_hidden_and_cache_files(tmp_path: Path) -> None:
    assert list(hash_inputs(experiment(tmp_path))) == ["input/events.jsonl", "variants/a.py"]


def test_names_a_new_run_by_its_start_minute_and_commit(tmp_path: Path) -> None:
    run, resumed = open_run(experiment(tmp_path), commit=COMMIT, variants=["a"], flags={}, now=AT)
    assert (run.id, resumed) == (f"20261124-1530-{COMMIT}", False)
    assert (run.dir / "out").is_dir()


def test_resumes_the_newest_unfinished_run_and_clears_its_marker(tmp_path: Path) -> None:
    folder = experiment(tmp_path)
    run, _ = open_run(folder, commit=COMMIT, variants=["a"], flags={}, now=AT)
    request_stop(folder)
    again, resumed = open_run(folder, commit=COMMIT, variants=["a"], flags={"maxUsd": 1}, now=AT)
    assert (again.id, resumed, again.stop_requested()) == (run.id, True, False)
    assert again.read()["flags"] == {"maxUsd": 1}


def test_starts_a_new_run_when_a_variant_file_changed(tmp_path: Path) -> None:
    folder = experiment(tmp_path)
    open_run(folder, commit=COMMIT, variants=["a"], flags={}, now=AT)
    (folder / "variants/a.py").write_text("x = 2\n")
    again, resumed = open_run(folder, commit=COMMIT, variants=["a"], flags={}, now=AT)
    assert (resumed, again.id) == (False, f"20261124-153005-{COMMIT}")


def test_drops_a_torn_ledger_line_and_cuts_it_on_resume(tmp_path: Path) -> None:
    folder = experiment(tmp_path)
    run, _ = open_run(folder, commit=COMMIT, variants=["a"], flags={}, now=AT)
    run.append({"unit": "data:a"})
    with (run.dir / "records.jsonl").open("a") as ledger:
        ledger.write('{"unit": "da')
    assert run.records() == [{"unit": "data:a"}]
    open_run(folder, commit=COMMIT, variants=["a"], flags={}, now=AT)
    assert (run.dir / "records.jsonl").read_text() == '{"unit": "data:a"}\n'


def test_refuses_a_stop_without_an_unfinished_run(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        request_stop(experiment(tmp_path))
    assert info.value.code == "lab.run.none"

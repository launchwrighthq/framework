import json
from pathlib import Path

import pytest

pytest_plugins = ["pytester"]

FILES = {
    "tests/unit/test_good": """
        import pytest

        def test_one():
            assert True

        @pytest.mark.xfail(strict=True, reason="T12: rounding is off by one")
        def test_known():
            assert 1 == 2
    """,
    "tests/unit/test_bad": """
        def test_one():
            assert 1 == 2, "one is not two"

        def test_two():
            assert True
    """,
}


def write_files(inner: pytest.Pytester) -> Path:
    inner.makefile(".py", **FILES)
    return inner.path / "record"


def read(folder: Path, name: str) -> object:
    return json.loads((folder / name).read_text())


@pytest.mark.parametrize("workers", ["0", "2"])
def test_writes_the_file_results_and_the_summary_into_the_record_folder(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch, workers: str
) -> None:
    folder = write_files(inner)
    monkeypatch.setenv("LW_TEST_RECORD_DIR", str(folder))
    result = inner.runpytest_subprocess("-n", workers)
    result.assert_outcomes(passed=2, failed=1, xfailed=1)

    results = read(folder, "pytest-results.json")
    assert isinstance(results, list)
    by_path = {row["path"]: row for row in results}
    assert sorted(by_path) == [
        "tests/unit/test_bad.py",
        "tests/unit/test_good.py",
    ]
    bad = by_path["tests/unit/test_bad.py"]
    assert {k: bad[k] for k in ("runner", "tier", "status", "tests")} == {
        "runner": "pytest",
        "tier": "unit",
        "status": "fail",
        "tests": 2,
    }
    assert bad["failures"] == ["tests/unit/test_bad.py::test_one: AssertionError: one is not two"]
    assert isinstance(bad["durationMs"], int)
    assert (
        by_path["tests/unit/test_good.py"]["status"],
        by_path["tests/unit/test_good.py"]["tests"],
    ) == ("pass", 2)

    summary = read(folder, "pytest-summary.json")
    assert isinstance(summary, dict)
    assert summary["skips"] == 0
    assert summary["xfails"] == [
        {"test": "tests/unit/test_good.py::test_known", "reason": "T12: rounding is off by one"}
    ]
    assert summary["seed"] == 1
    assert summary["workers"]["cap"] == 16
    assert "<testsuite" in (folder / "pytest-junit.xml").read_text()


@pytest.mark.parametrize("workers", ["0", "2"])
def test_appends_each_file_result_to_the_progress_file_as_the_file_ends(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch, workers: str
) -> None:
    folder = write_files(inner)
    monkeypatch.setenv("LW_TEST_RECORD_DIR", str(folder))
    inner.runpytest_subprocess("-n", workers)

    text = (folder / "pytest-progress.jsonl").read_text()
    assert text.endswith("\n")
    rows = [json.loads(line) for line in text.splitlines()]
    assert sorted((row["path"], row["status"], row["tests"]) for row in rows) == [
        ("tests/unit/test_bad.py", "fail", 2),
        ("tests/unit/test_good.py", "pass", 2),
    ]
    results = read(folder, "pytest-results.json")
    assert isinstance(results, list)
    assert {row["path"]: row for row in rows} == {row["path"]: row for row in results}


def test_marks_a_file_whose_worker_crashed(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_crash": """
                import os

                def test_ends_the_worker():
                    os._exit(3)
            """
        },
    )
    folder = inner.path / "record"
    monkeypatch.setenv("LW_TEST_RECORD_DIR", str(folder))
    inner.runpytest_subprocess("-n", "2")
    results = read(folder, "pytest-results.json")
    assert isinstance(results, list)
    (row,) = results
    assert (row["path"], row["status"]) == ("tests/unit/test_crash.py", "crash")
    assert "crashed" in row["failures"][0]


def test_writes_no_record_without_the_folder_variable(inner: pytest.Pytester) -> None:
    write_files(inner)
    inner.runpytest_subprocess()
    assert not (inner.path / "record").exists()

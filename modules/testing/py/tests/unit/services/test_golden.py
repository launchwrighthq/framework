from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.testing.services.golden import check_golden


def test_passes_a_value_equal_to_the_golden_file(tmp_path: Path) -> None:
    file = tmp_path / "report" / "summary.txt"
    file.parent.mkdir()
    file.write_text("total 3\n")
    check_golden(file, "total 3\n", test_file="tests/unit/test_report.py", update=False, ci=False)


def test_prints_the_diff_and_the_update_command_on_a_mismatch(tmp_path: Path) -> None:
    file = tmp_path / "summary.txt"
    file.write_text("total 3\n")
    with pytest.raises(AssertionError) as caught:
        check_golden(
            file, "total 4\n", test_file="tests/unit/test_report.py", update=False, ci=False
        )
    message = str(caught.value)
    assert "-total 3" in message
    assert "+total 4" in message
    assert "lw test tests/unit/test_report.py --update-golden" in message


def test_writes_an_object_as_indented_json_on_update(tmp_path: Path) -> None:
    file = tmp_path / "shape" / "order.json"
    check_golden(file, {"b": 1, "a": [2]}, test_file="t.py", update=True, ci=False)
    assert file.read_text() == '{\n  "b": 1,\n  "a": [\n    2\n  ]\n}\n'


def test_fails_a_missing_golden_file_with_the_update_command(tmp_path: Path) -> None:
    with pytest.raises(AssertionError) as caught:
        check_golden(tmp_path / "none.txt", "x", test_file="t.py", update=False, ci=False)
    assert "lw test t.py --update-golden" in str(caught.value)


def test_refuses_update_golden_when_ci_is_true(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        check_golden(tmp_path / "x.txt", "x", test_file="t.py", update=True, ci=True)
    assert caught.value.code == "testing.env"
    assert not (tmp_path / "x.txt").exists()

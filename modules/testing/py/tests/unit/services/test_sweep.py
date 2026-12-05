import pytest
from launchwright.testing import sweep


def test_runs_every_row_when_all_rows_pass() -> None:
    seen: list[int] = []
    sweep(list(range(20)), seen.append)
    assert seen == list(range(20))


def test_reports_every_failing_row_in_one_error() -> None:
    def check(n: int) -> None:
        assert n % 7 != 0, f"{n} is a multiple of 7"

    with pytest.raises(AssertionError) as caught:
        sweep(list(range(1, 20)), check)
    message = str(caught.value)
    assert "2 of 19 rows failed" in message
    assert "row 6: 7: 7 is a multiple of 7" in message
    assert "row 13: 14: 14 is a multiple of 7" in message

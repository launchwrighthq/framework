import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError, check_timestamp, parse_signature_header

CASES_FILE = Path(__file__).parents[3] / "fixtures" / "shared-helpers.cases.json"
CASES: dict[str, Any] = json.loads(CASES_FILE.read_text(encoding="utf-8"))
HEADERS: list[dict[str, Any]] = CASES["signatureHeader"]
TIMESTAMPS: dict[str, Any] = CASES["timestamp"]


@pytest.mark.parametrize("case", HEADERS, ids=[c["header"] or "empty" for c in HEADERS])
def test_reads_the_entries_of_each_header_as_the_ts_kernel(case: dict[str, Any]) -> None:
    assert parse_signature_header(case["header"]) == case["entries"]


@pytest.mark.parametrize("case", TIMESTAMPS["cases"], ids=lambda c: repr(c["ts"]))
def test_checks_each_timestamp_as_the_ts_kernel(case: dict[str, Any]) -> None:
    now_ms, tolerance = TIMESTAMPS["nowMs"], TIMESTAMPS["toleranceSec"]
    if "code" in case:
        with pytest.raises(LaunchwrightError) as caught:
            check_timestamp(case["ts"], now_ms, tolerance)
        assert caught.value.code == case["code"]
    else:
        assert check_timestamp(case["ts"], now_ms, tolerance) == case["seconds"]


def test_formats_whole_seconds_of_a_millisecond_value_as_an_integer() -> None:
    """A signed string holds the seconds as text, and TS prints 1699999998, not 1699999998.0."""
    seconds = check_timestamp("1699999998000", TIMESTAMPS["nowMs"], TIMESTAMPS["toleranceSec"])
    assert f"{seconds}" == "1699999998"


def test_names_the_skew_and_the_tolerance_in_the_context() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        check_timestamp("1700000301", TIMESTAMPS["nowMs"], TIMESTAMPS["toleranceSec"])
    assert caught.value.context == {"skew_sec": 301, "tolerance_sec": 300}

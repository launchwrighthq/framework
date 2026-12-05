import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.lab import ANSWER_INPUT, ANSWER_RECORD, LabMeta, RunRecord
from launchwright.testing import sweep
from pydantic import TypeAdapter, ValidationError

# The TS tests read the same files: a name that starts with valid- parses, refused- fails.
GOLDEN = Path(__file__).parents[4] / "fixtures" / "golden"


def golden(kind: str) -> list[tuple[str, bool, Any]]:
    files = sorted((GOLDEN / kind).glob("*.json"))
    return [(f.stem, f.stem.startswith("valid-"), json.loads(f.read_text())) for f in files]


def accepts(adapter: TypeAdapter[Any], doc: Any) -> bool:
    try:
        adapter.validate_python(doc)
    except ValidationError:
        return False
    return True


def check(adapter: TypeAdapter[Any], kind: str) -> None:
    cases = golden(kind)
    assert any(valid for _, valid, _ in cases)
    assert any(not valid for _, valid, _ in cases)

    def one(case: tuple[str, bool, Any]) -> None:
        name, valid, doc = case
        assert accepts(adapter, doc) is valid, name

    sweep(cases, one)


def test_meta_accepts_and_refuses_the_golden_cases() -> None:
    check(TypeAdapter(LabMeta), "meta")


def test_answer_record_accepts_and_refuses_the_golden_cases() -> None:
    check(ANSWER_RECORD, "answer")


def test_run_record_accepts_and_refuses_the_golden_cases() -> None:
    check(TypeAdapter(RunRecord), "run")


def test_meta_names_the_missing_field_of_a_status() -> None:
    with pytest.raises(ValidationError, match="ref: status shipped needs ref"):
        LabMeta.model_validate(golden_doc("meta", "refused-shipped-without-ref"))


def test_meta_refuses_a_dated_follows_with_the_slug_rule() -> None:
    with pytest.raises(ValidationError, match="a slug holds no date"):
        LabMeta.model_validate(golden_doc("meta", "refused-dated-follows"))


def test_answer_input_takes_a_post_without_the_server_fields() -> None:
    posted = {"item": "item1", "kind": "pair", "value": "b", "person": "ann"}
    answer = ANSWER_INPUT.validate_python(posted)
    assert ANSWER_INPUT.dump_python(answer, exclude_none=True) == posted
    assert not accepts(ANSWER_INPUT, golden_doc("answer", "valid-choice"))


def test_run_record_dumps_the_camel_case_keys_of_the_file() -> None:
    doc = golden_doc("run", "valid-baseline")
    run = RunRecord.model_validate(doc)
    assert run.model_dump(by_alias=True, exclude_none=True) == doc


def golden_doc(kind: str, name: str) -> Any:
    return json.loads((GOLDEN / kind / f"{name}.json").read_text())

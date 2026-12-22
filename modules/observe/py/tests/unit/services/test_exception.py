import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import set_redact_lists
from launchwright.observe import build_event

CASES: list[dict[str, str]] = json.loads(
    (Path(__file__).parents[4] / "fixtures" / "url-params.cases.json").read_text(encoding="utf-8")
)


@pytest.fixture(autouse=True)
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


def message(event: dict[str, Any]) -> str:
    return str(event["exception"]["values"][0]["value"])


@pytest.mark.parametrize("case", CASES, ids=[c["text"] for c in CASES])
def test_hides_secret_url_parameters_in_the_message_a_tag_and_the_request_url(
    case: dict[str, str],
) -> None:
    text = case["text"]
    event = build_event(RuntimeError(text), {"tags": {"target": text}, "request": {"url": text}})
    got = {message(event), event["tags"]["target"], event["request"]["url"]}
    assert got == {case["scrubbed"]}


def test_hides_a_project_word_and_keeps_an_allowed_parameter() -> None:
    set_redact_lists(words=["voucher"], allow=["code"])
    event = build_event(RuntimeError("/a?voucher=v&code=c&token=t"))
    assert message(event) == "/a?voucher=[scrubbed]&code=c&token=[scrubbed]"

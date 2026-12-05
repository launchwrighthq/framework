import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel.key_words import set_redact_lists
from launchwright.secrets import REDACTED, key_words, redact

KERNEL_CASES_FILE = Path(__file__).parents[5] / "kernel" / "fixtures" / "secret-keys.cases.json"
KERNEL_CASES: list[dict[str, Any]] = json.loads(KERNEL_CASES_FILE.read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


def test_redacts_secret_keys_at_any_depth() -> None:
    value = {
        "user": "alice",
        "Password": "p",
        "client_secret": "s",
        "apiToken": "t",
        "x-api-key": "k",
        "headers": {"Authorization": "Bearer abc", "accept": "json"},
        "list": [{"privateKey": "pk", "id": 1}, "plain"],
        "nested": {"deeper": {"refreshTOKEN": "r", "count": 2}},
    }
    assert redact(value) == {
        "user": "alice",
        "Password": REDACTED,
        "client_secret": REDACTED,
        "apiToken": REDACTED,
        "x-api-key": REDACTED,
        "headers": {"Authorization": REDACTED, "accept": "json"},
        "list": [{"privateKey": REDACTED, "id": 1}, "plain"],
        "nested": {"deeper": {"refreshTOKEN": REDACTED, "count": 2}},
    }


def test_redacts_given_keys_in_any_case() -> None:
    assert redact({"email": "a@b.c", "SSN": "1", "name": "x"}, ["ssn", "Email"]) == {
        "email": REDACTED,
        "SSN": REDACTED,
        "name": "x",
    }


def test_does_not_change_the_input() -> None:
    value = {"token": "t", "inner": {"password": "p"}}
    redact(value)
    assert value == {"token": "t", "inner": {"password": "p"}}


def test_cycles_and_shared_objects() -> None:
    shared = {"password": "p", "ok": 1}
    value: dict[str, Any] = {"one": shared, "two": shared}
    value["self"] = value
    assert redact(value) == {
        "one": {"password": REDACTED, "ok": 1},
        "two": {"password": REDACTED, "ok": 1},
        "self": "[circular]",
    }


def test_tuples_and_primitives() -> None:
    assert redact(({"token": 1}, 2)) == ({"token": REDACTED}, 2)
    assert redact("text") == "text"
    assert redact(None) is None


def test_redacts_only_whole_words_of_a_key() -> None:
    value = {"monkey": 1, "tokenizer": 2, "keyboard": 3, "APIKey": 4, "db.password": 5, "key": 6}
    assert redact({**value, "apiKeys": 7, "secrets": {"a": 1}}) == {
        "monkey": 1,
        "tokenizer": 2,
        "keyboard": 3,
        "APIKey": REDACTED,
        "db.password": REDACTED,
        "key": REDACTED,
        "apiKeys": REDACTED,
        "secrets": REDACTED,
    }


def test_adds_the_project_words_and_keeps_the_project_allow_keys() -> None:
    set_redact_lists(words=["otp"], allow=["sort_key"])
    value = {"otpCode": "1", "sort_key": "name", "page_token": "p", "api_key": "k"}
    assert redact(value, allow=["page_token"]) == {
        "otpCode": REDACTED,
        "sort_key": "name",
        "page_token": "p",
        "api_key": REDACTED,
    }


def test_keeps_the_keys_of_the_allow_list_in_any_case() -> None:
    value = {"sort_key": "name", "api_key": "k", "SSN": "1"}
    assert redact(value, ["ssn"], allow=["SORT_KEY", "ssn"]) == {
        "sort_key": "name",
        "api_key": REDACTED,
        "SSN": REDACTED,
    }


@pytest.mark.parametrize(
    ("key", "words"),
    [
        ("x-api-key", ["x", "api", "key"]),
        ("refreshTOKEN", ["refresh", "TOKEN"]),
        ("APIKey", ["API", "Key"]),
        ("client_secret.v2", ["client", "secret", "v", "2"]),
        ("monkey", ["monkey"]),
    ],
)
def test_splits_a_key_into_words(key: str, words: list[str]) -> None:
    assert key_words(key) == words


@pytest.mark.parametrize("case", KERNEL_CASES, ids=[one["key"] for one in KERNEL_CASES])
def test_redacts_the_secret_keys_of_the_shared_kernel_cases(case: dict[str, Any]) -> None:
    expected = REDACTED if case["secret"] else 1
    assert redact({case["key"]: 1}) == {case["key"]: expected}
    assert key_words(case["key"]) == case["words"]

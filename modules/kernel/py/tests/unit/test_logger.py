import io
import json
from collections.abc import Iterator
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError, json_logger
from launchwright.kernel.key_words import set_redact_lists


@pytest.fixture(autouse=True)
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


def lines(stream: io.StringIO) -> list[dict[str, Any]]:
    return [json.loads(line) for line in stream.getvalue().splitlines()]


def test_writes_one_json_line_per_record() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.json")
    log.info("hello", extra={"user_id": 7})
    [entry] = lines(out)
    assert entry["level"] == "info"
    assert entry["msg"] == "hello"
    assert entry["logger"] == "lw.test.json"
    assert entry["user_id"] == 7
    assert "time" in entry


def test_level_filters_records() -> None:
    out = io.StringIO()
    log = json_logger(level="warn", stream=out, name="lw.test.level")
    log.info("dropped")
    log.warning("kept")
    assert [e["msg"] for e in lines(out)] == ["kept"]


def test_unknown_level_raises() -> None:
    with pytest.raises(LaunchwrightError) as info:
        json_logger(level="loud")
    assert info.value.code == "kernel.logger.level"


def test_redacts_password_token_secret_keys_at_any_depth() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.redact")
    log.info(
        "login",
        extra={
            "password": "hunter2",
            "api_token": "t-123",
            "nested": {"client_secret": "s-1", "ok": "visible"},
            "items": [{"token": "t-2"}],
        },
    )
    [entry] = lines(out)
    raw = out.getvalue()
    for value in ("hunter2", "t-123", "s-1", "t-2"):
        assert value not in raw
    assert entry["password"] == "[redacted]"
    assert entry["api_token"] == "[redacted]"
    assert entry["nested"] == {"client_secret": "[redacted]", "ok": "visible"}
    assert entry["items"] == [{"token": "[redacted]"}]


def test_custom_redact_list() -> None:
    out = io.StringIO()
    log = json_logger(redact=("card",), stream=out, name="lw.test.custom")
    log.info("pay", extra={"card_number": "4242", "password": "visible-now"})
    [entry] = lines(out)
    assert entry["card_number"] == "[redacted]"
    assert entry["password"] == "visible-now"


def test_calling_twice_does_not_duplicate_lines() -> None:
    out = io.StringIO()
    json_logger(stream=io.StringIO(), name="lw.test.twice")
    log = json_logger(stream=out, name="lw.test.twice")
    log.info("once")
    assert len(lines(out)) == 1


def test_child_logger_writes_through_parent() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.parent")
    log.getChild("mail").info("sent")
    [entry] = lines(out)
    assert entry["logger"] == "lw.test.parent.mail"


def test_exception_is_logged_as_error_field() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.exc")
    try:
        raise ValueError("bad")
    except ValueError:
        log.exception("failed")
    [entry] = lines(out)
    assert entry["level"] == "error"
    assert "ValueError: bad" in entry["error"]


def test_bindings_go_on_every_line_and_a_record_field_wins() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.bindings", bindings={"release": "1842-a1b2c3d"})
    log.info("a")
    log.getChild("child").info("b", extra={"release": "own"})
    assert [(e["msg"], e["release"]) for e in lines(out)] == [("a", "1842-a1b2c3d"), ("b", "own")]


def test_redacts_whole_secret_words_of_a_key_only() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.words")
    log.info(
        "call",
        extra={
            "api_key": "k-1",
            "Authorization": "Bearer b-1",
            "refreshTOKEN": "r-1",
            "monkey": "visible",
            "tokenizer": "visible",
        },
    )
    [entry] = lines(out)
    keys = ("api_key", "Authorization", "refreshTOKEN", "monkey", "tokenizer")
    assert {k: entry[k] for k in keys} == {
        "api_key": "[redacted]",
        "Authorization": "[redacted]",
        "refreshTOKEN": "[redacted]",
        "monkey": "visible",
        "tokenizer": "visible",
    }


def test_keeps_a_key_name_such_as_a_config_key_visible() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.key")
    log.info("stored", extra={"key": "retry_limit", "cache_key": "c-1"})
    [entry] = lines(out)
    assert (entry["key"], entry["cache_key"]) == ("retry_limit", "c-1")


def test_redacts_the_project_words_and_keeps_the_project_allow_keys_visible() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.project")
    set_redact_lists(words=["otp"], allow=["session_token"])
    log.info("login", extra={"otp": "123456", "session_token": "s-1", "password": "p"})
    [entry] = lines(out)
    assert {k: entry[k] for k in ("otp", "session_token", "password")} == {
        "otp": "[redacted]",
        "session_token": "s-1",
        "password": "[redacted]",
    }


def test_keeps_a_key_of_the_allow_argument_visible() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.allow", allow=["token_count"])
    log.info("call", extra={"token_count": 12, "token": "t"})
    [entry] = lines(out)
    assert (entry["token_count"], entry["token"]) == (12, "[redacted]")

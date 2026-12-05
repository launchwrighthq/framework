"""The value scrubber: the rules of the TS twin ``scrub.mts``."""

import pytest
from launchwright.observe import cut_url, cut_urls_in, scrub_string, scrub_value
from launchwright.observe.services.scrub import MAX_CHARS, TRUNCATED

BOT_TOKEN = f"123456789:{'A' * 20}b_c-{'d' * 11}"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            "connect failed: postgres://app:fixture-pw@db:5432/app",
            "connect failed: postgres://app:[redacted]@db:5432/app",
        ),
        ("redis://:fixture-pw@cache:6379/0 refused", "redis://:[redacted]@cache:6379/0 refused"),
        ("amqp://guest:fixture-pw@mq/vhost", "amqp://guest:[redacted]@mq/vhost"),
        (
            "header Authorization: Bearer eyJhbGciOi.payload.sig",
            "header Authorization: Bearer [redacted]",
        ),
        (
            f"POST https://api.telegram.org/bot{BOT_TOKEN}/sendMessage 502",
            "POST https://api.telegram.org/bot[redacted]/sendMessage 502",
        ),
        (f"token {BOT_TOKEN} revoked", "token [redacted] revoked"),
    ],
)
def test_removes_the_secret_from_a_string(text: str, expected: str) -> None:
    assert scrub_string(text) == expected


@pytest.mark.parametrize("password", ["p@ss", "pa/ss", "pa#ss", "pa?ss", "a@b/c?d#e"])
def test_removes_a_url_password_that_holds_a_delimiter(password: str) -> None:
    text = f"connect failed: postgres://app:{password}@db:5432/app?sslmode=require"
    assert scrub_string(text) == (
        "connect failed: postgres://app:[redacted]@db:5432/app?sslmode=require"
    )


def test_removes_a_url_password_after_a_long_run_of_scheme_characters() -> None:
    assert scrub_string("x" * 40 + "postgres://u:fixture-pw@h/d") == (
        "x" * 40 + "postgres://u:[redacted]@h/d"
    )


def test_cuts_a_long_string_at_a_word_boundary() -> None:
    text = "word " * 5_000
    head = text[:MAX_CHARS]
    assert scrub_string(text) == head[: head.rfind(" ") + 1] + TRUNCATED
    assert scrub_string("a://" * 10_000) == TRUNCATED
    assert cut_urls_in("a://" * 10_000) == "a://" * 10_000


def test_keeps_a_url_without_a_password_and_a_time_of_day() -> None:
    text = "GET https://user@example.com/a?b=1 at 12:30:45"
    assert scrub_string(text) == text


def test_cuts_the_bound_values_that_a_query_error_appends() -> None:
    drizzle = "Failed query: select 1 where id = $1\nparams: 42,secret-row-value"
    assert scrub_string(drizzle) == "Failed query: select 1 where id = $1"
    sqlalchemy = (
        "(psycopg.errors.UniqueViolation) duplicate key\n[SQL: INSERT INTO t VALUES (%(a)s)]"
        "\n[parameters: {'a': 'secret-row-value'}]\n(Background on this error at: x)"
    )
    assert scrub_string(sqlalchemy) == (
        "(psycopg.errors.UniqueViolation) duplicate key\n[SQL: INSERT INTO t VALUES (%(a)s)]"
        "\n(Background on this error at: x)"
    )


def test_scrubs_every_string_at_every_level_and_keeps_other_values() -> None:
    value = {"a": ["postgres://u:fixture-pw@h/d", 3], "b": {"c": "Bearer abc", "d": True}}
    assert scrub_value(value) == {
        "a": ["postgres://u:[redacted]@h/d", 3],
        "b": {"c": "Bearer [redacted]", "d": True},
    }
    assert value["b"] == {"c": "Bearer abc", "d": True}


def test_drops_the_row_value_keys_only_with_drop_keys() -> None:
    value = {"detail": "Key (email)=(a@b.c) exists", "nested": {"params": [1], "where": "x"}}
    assert scrub_value({**value, "code": "23505"}, drop_keys=True) == {
        "nested": {},
        "code": "23505",
    }
    assert scrub_value(value) == value


def test_removes_the_query_and_fragment_of_each_url_in_a_text() -> None:
    text = "GET https://a.example/x?t=1 then wss://b.example/s#k and /local?q=2"
    assert cut_urls_in(text) == "GET https://a.example/x then wss://b.example/s and /local"
    assert cut_urls_in("why did a/b fail? retry in 5s") == "why did a/b fail? retry in 5s"
    assert cut_url("https://app.example.com/enter?x=1#t=signed-token") == (
        "https://app.example.com/enter"
    )

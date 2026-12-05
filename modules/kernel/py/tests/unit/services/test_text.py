import pytest
from launchwright.kernel import LaunchwrightError, escape_html, message_of


@pytest.mark.parametrize(
    ("err", "expected"),
    [
        (ValueError("bad value"), "bad value"),
        (LaunchwrightError("kernel.test", "coded message"), "coded message"),
        ("plain text", "plain text"),
        (42, "42"),
        (None, "None"),
    ],
)
def test_message_of_gives_the_message_of_an_error_or_a_value(err: object, expected: str) -> None:
    assert message_of(err) == expected


def test_message_of_gives_the_class_name_for_an_empty_exception() -> None:
    assert message_of(TimeoutError()) == "TimeoutError"


def test_escape_html_escapes_the_five_characters() -> None:
    assert escape_html('<a href="x">Tom & Jerry\'s</a>') == (
        "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;"
    )


def test_escape_html_escapes_an_ampersand_once() -> None:
    assert escape_html("&amp;") == "&amp;amp;"


def test_escape_html_keeps_text_without_special_characters() -> None:
    assert escape_html("plain text 123") == "plain text 123"

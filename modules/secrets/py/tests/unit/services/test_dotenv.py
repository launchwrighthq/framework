import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.secrets import parse_dotenv


def test_reads_plain_exported_quoted_and_commented_lines() -> None:
    text = "\n".join(
        [
            "# a comment",
            "",
            "PLAIN=value",
            "export EXPORTED=yes",
            "SINGLE='keeps \\n and $HOME as text'",
            'DOUBLE="line1\\nline2\\t\\"q\\""',
            "INLINE=value # a comment",
            "HASH_IN_VALUE=a#b",
            "EMPTY=",
            "  INDENTED = spaced  ",
            'MULTI="first',
            'second"',
            "PLAIN=later wins",
        ]
    )
    assert parse_dotenv(text) == {
        "PLAIN": "later wins",
        "EXPORTED": "yes",
        "SINGLE": "keeps \\n and $HOME as text",
        "DOUBLE": 'line1\nline2\t"q"',
        "INLINE": "value",
        "HASH_IN_VALUE": "a#b",
        "EMPTY": "",
        "INDENTED": "spaced",
        "MULTI": "first\nsecond",
    }


def test_accepts_crlf_line_ends_and_a_byte_order_mark() -> None:
    assert parse_dotenv('\ufeffA=1\r\nB="2"\r\n') == {"A": "1", "B": "2"}


@pytest.mark.parametrize(
    "text",
    [
        "GOOD=1\nnot a pair do-not-print-this-value",
        'A="do-not-print-this-value',
        "A='do-not-print-this-value' trailing",
    ],
)
def test_names_the_file_and_the_line_of_a_bad_line_never_the_value(text: str) -> None:
    with pytest.raises(LaunchwrightError) as info:
        parse_dotenv(text, "app.env")
    assert info.value.code == "secrets.dotenv.parse"
    assert info.value.message.startswith("app.env:")
    assert "do-not-print-this-value" not in info.value.message

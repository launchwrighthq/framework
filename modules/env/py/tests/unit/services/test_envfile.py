from pathlib import Path

import pytest
from launchwright.env import parse_env_text, read_env_file
from launchwright.kernel import LaunchwrightError

TEXT = """# Database
DATABASE_URL=postgres://u@127.0.0.1/app
export API_TOKEN='a $literal'
GREETING="line\\nnext \\"quoted\\""
not a key line
DATABASE_URL=postgres://u@127.0.0.1/second
"""


def test_reads_exported_and_quoted_values_and_keeps_the_last_line() -> None:
    assert parse_env_text(TEXT) == {
        "DATABASE_URL": "postgres://u@127.0.0.1/second",
        "API_TOKEN": "a $literal",
        "GREETING": 'line\nnext "quoted"',
    }


def test_gives_no_values_for_a_missing_env_file(tmp_path: Path) -> None:
    assert read_env_file(tmp_path / "absent") == {}


def test_raises_a_read_error_that_names_only_the_file(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        read_env_file(tmp_path)
    assert caught.value.code == "env.file.read"
    assert caught.value.context == {"file": str(tmp_path)}

"""Python ``pending_migrations`` and the TS runner read one folder the same way."""

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
from launchwright.db import pending_migrations
from launchwright.kernel import LaunchwrightError

ROOT = Path(__file__).parents[6]
CLI = ROOT / "modules" / "db" / "ts" / "tests" / "support" / "migrations-cli.mts"
FIXTURE = ROOT / "modules" / "db" / "fixtures" / "migrations" / "0001_items.sql"
CRLF = "create table crlf_notes (body text default 'café');\r\n".encode()


def ts(action: str, url: str, folder: Path) -> dict[str, Any]:
    run = subprocess.run(
        ["node", "--import", "tsx", str(CLI), action, url, str(folder)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    result: dict[str, Any] = json.loads(run.stdout.strip().splitlines()[-1])
    return result


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    """The fixture migration that the template applied, and one CRLF file with a non-ASCII byte."""
    shutil.copy(FIXTURE, tmp_path / FIXTURE.name)
    (tmp_path / "0002_crlf.sql").write_bytes(CRLF)
    return tmp_path


def test_lists_the_same_pending_files_as_the_ts_runner(fresh_database: str, folder: Path) -> None:
    assert pending_migrations(fresh_database, folder) == ["0002_crlf.sql"]
    assert ts("pending", fresh_database, folder) == {"pending": ["0002_crlf.sql"]}
    assert ts("migrate", fresh_database, folder) == {"applied": ["0002_crlf.sql"]}
    assert pending_migrations(fresh_database, folder) == []


def test_refuses_a_file_that_changed_after_the_ts_runner_applied_it(
    fresh_database: str, folder: Path
) -> None:
    assert ts("migrate", fresh_database, folder) == {"applied": ["0002_crlf.sql"]}
    (folder / "0002_crlf.sql").write_bytes(CRLF.replace(b"\r\n", b"\n"))
    with pytest.raises(LaunchwrightError) as caught:
        pending_migrations(fresh_database, folder)
    assert (caught.value.code, caught.value.context) == (
        "db.migration.changed",
        {"migration": "0002_crlf.sql"},
    )
    assert ts("pending", fresh_database, folder) == {"error": "db.migration.changed"}


def test_lists_every_file_while_the_migration_table_is_missing(
    fresh_database: str, folder: Path
) -> None:
    assert pending_migrations(fresh_database, folder, table="other_migrations") == [
        "0001_items.sql",
        "0002_crlf.sql",
    ]

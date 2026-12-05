"""The pending migrations of a database, with the rules of the TS runner.

The files are the ``.sql`` files of the folder in name order. The checksum is the sha256 of the
UTF-8 text, as ``readMigrations`` of ``services/migrate.mts`` reads it: no newline change.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

import psycopg
from launchwright.kernel import LaunchwrightError, libpq_url
from psycopg import sql


@dataclass(frozen=True)
class MigrationFile:
    """A migration file: its name, its text and the sha256 of its text."""

    name: str
    text: str
    checksum: str


def migration_checksum(data: bytes) -> str:
    """The checksum of the bytes of a migration file, the same as the TS runner gives."""
    return hashlib.sha256(data.decode("utf-8", errors="replace").encode()).hexdigest()


def read_migrations(folder: Path) -> list[MigrationFile]:
    """The migration files of ``folder`` in name order. A missing folder has none."""
    if not folder.is_dir():
        return []
    out = []
    for path in sorted(folder.glob("*.sql"), key=lambda p: p.name):
        data = path.read_bytes()
        text = data.decode("utf-8", errors="replace")
        out.append(MigrationFile(path.name, text, migration_checksum(data)))
    return out


def _applied(url: str, schema: str, table: str) -> dict[str, str]:
    """The name and checksum of each applied migration. None when the table is missing."""
    qualified = sql.SQL("{}.{}").format(sql.Identifier(schema), sql.Identifier(table))
    try:
        conn = psycopg.connect(libpq_url(url))
    except psycopg.OperationalError as error:
        raise LaunchwrightError(
            "db.connect", f"Cannot connect to the database to read the migrations: {error}"
        ) from error
    with conn:
        found = conn.execute(
            "select to_regclass(%s)", (qualified.as_string(conn),)
        ).fetchone()
        if found is None or found[0] is None:
            return {}
        rows = conn.execute(sql.SQL("select name, checksum from {}").format(qualified))
        return {str(name): str(checksum) for name, checksum in rows}


def pending_migrations(
    url: str, folder: str | Path, *, schema: str = "public", table: str = "db_migrations"
) -> list[str]:
    """The files of ``folder`` that the database of ``url`` has not applied, in name order.

    ``table`` in ``schema`` holds the applied files, as ``db.tables`` and ``db.schema`` name
    them. A file whose text changed after it was applied raises ``db.migration.changed``. The
    drizzle-kit baseline of ``db.adopt`` is not read.
    """
    files = read_migrations(Path(folder))
    applied = _applied(url, schema, table)
    for file in files:
        done = applied.get(file.name)
        if done is not None and done != file.checksum:
            raise LaunchwrightError(
                "db.migration.changed",
                f"Migration {file.name} changed after it was applied. Restore the file and put"
                " the change in a new migration.",
                context={"migration": file.name},
            )
    return [f.name for f in files if f.name not in applied]

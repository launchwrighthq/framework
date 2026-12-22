"""Real Postgres for tests.

One template database per Postgres user, checkout and schema, built once under an advisory lock,
and one database per test worker cloned from it. The names, the schema hash, the lock key and the
database comment match ``@launchwrighthq/db/testing``, so TS and Python share one template.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import time
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote, unquote, urlencode, urlsplit, urlunsplit

import psycopg
from launchwright.db.services.lock_classes import lock_class
from launchwright.db.services.migrations import MigrationFile, read_migrations
from launchwright.kernel import LaunchwrightError, libpq_url
from launchwright.kernel.testing import lane_number, worker_number
from psycopg import sql
from sqlalchemy import Engine
from sqlalchemy.ext.asyncio import AsyncEngine

TEST_SESSION_OPTIONS = "-c lock_timeout=15s -c idle_in_transaction_session_timeout=60s"
"""Every test session gets these settings, so a leaked lock or transaction fails with a name."""

STATEMENT_BREAKPOINT = "--> statement-breakpoint"
NO_TRANSACTION = re.compile(r"-- lw:no-transaction[ \t]*(?:\r?\n|$)")
"""The first line of a migration file that runs statement by statement outside a transaction."""
MIGRATIONS_TABLE = "db_migrations"
MIGRATION_LOCK = lock_class("db.migration")
CLONE_WAITS = (0.5, 1.0, 2.0, 4.0)
"""The waits in seconds between two tries of a clone while another session reads the template."""
NAME = re.compile(r"[a-z0-9_]+")


def _short_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:8]


def schema_hash(migrations: Path | None) -> str:
    """8 hex of the name and text of each migration file. No folder gives the hash of no text."""
    text = ""
    for file in read_migrations(migrations) if migrations is not None else []:
        text += f"{file.name}\0{file.text}\0"
    return _short_hash(text)


def _migrations_table(conn: psycopg.Connection[tuple[object, ...]]) -> None:
    conn.execute(
        sql.SQL(
            "create table if not exists {} (name text primary key, checksum text not null,"
            " applied_at timestamp with time zone not null default now())"
        ).format(sql.Identifier(MIGRATIONS_TABLE))
    )


def _apply_file(conn: psycopg.Connection[tuple[object, ...]], file: MigrationFile) -> None:
    for statement in file.text.split(STATEMENT_BREAKPOINT):
        if statement.strip():
            conn.execute(statement.strip().encode())
    conn.execute(
        sql.SQL("insert into {} (name, checksum) values (%s, %s)").format(
            sql.Identifier(MIGRATIONS_TABLE)
        ),
        (file.name, file.checksum),
    )


def apply_migrations(url: str, migrations: Path | None, *, batch: bool = False) -> None:
    """Apply the migration files under the migration lock.

    Default: all files in one transaction. ``batch`` (``db.testing.batchTemplate``) runs each
    file in its own transaction, as ``migrate()`` of the TS side does, so a schema with many
    tables stays under ``max_locks_per_transaction`` (SQLSTATE 53200). A file that starts with
    ``-- lw:no-transaction`` commits each statement alone, and turns ``batch`` on for every file.
    """
    files = read_migrations(migrations) if migrations is not None else []
    if not batch and not any(NO_TRANSACTION.match(file.text) for file in files):
        with psycopg.connect(libpq_url(url)) as conn:
            conn.execute("select pg_advisory_xact_lock(%s)", (MIGRATION_LOCK,))
            _migrations_table(conn)
            for file in files:
                _apply_file(conn, file)
        return
    with psycopg.connect(libpq_url(url), autocommit=True) as conn:
        conn.execute("select pg_advisory_lock(%s)", (MIGRATION_LOCK,))
        try:
            _migrations_table(conn)
            for file in files:
                alone = NO_TRANSACTION.match(file.text) is not None
                with nullcontext() if alone else conn.transaction():
                    _apply_file(conn, file)
        finally:
            conn.execute("select pg_advisory_unlock(%s)", (MIGRATION_LOCK,))


def checkout_root(environ: Mapping[str, str] | None = None, cwd: Path | None = None) -> str:
    """The checkout that runs the tests.

    ``LW_TEST_CHECKOUT`` (set by ``lw test``), else the nearest folder from the working folder
    that holds ``.git``, else the working folder.
    """
    env = os.environ if environ is None else environ
    if env.get("LW_TEST_CHECKOUT"):
        return env["LW_TEST_CHECKOUT"]
    start = (cwd or Path.cwd()).resolve()
    for folder in (start, *start.parents):
        if (folder / ".git").exists():
            return str(folder)
    return str(start)


@dataclass(frozen=True)
class CommittedDb:
    """The worker database URL, for code that opens its own connection, and an engine on it."""

    url: str
    engine: AsyncEngine


@dataclass(frozen=True)
class SyncCommittedDb:
    """The worker database URL and a sync engine on it, for sync code under test."""

    url: str
    engine: Engine


@dataclass(frozen=True)
class DatabaseNames:
    """The names ``lwt_<owner>_<schema>_tpl`` and ``lwt_<owner>_<schema>_w<N>``."""

    prefix: str

    @property
    def template(self) -> str:
        return f"{self.prefix}_tpl"

    def worker(self, n: int) -> str:
        return f"{self.prefix}_w{n}"


def database_user(url: str) -> str:
    """The decoded Postgres user of the server URL ``url``. No user gives the empty user."""
    return unquote(urlsplit(url).username or "")


def database_names(
    checkout: str, schema: str, user: str, lane: int | None = None
) -> DatabaseNames:
    """The names of ``user``, ``checkout``, ``schema`` and ``lane`` (default: ``lane_number()``).

    ``<owner>`` is 8 hex of the SHA-256 of the text ``<user>@<checkout>``, so each Postgres role
    gets its own databases when two workspaces of one host sync to one checkout path. A lane from
    1 adds ``#<lane>`` to the text, so two runs of one checkout at once get their own databases.
    Lane 0 keeps the names without a lane.
    """
    run_lane = lane_number() if lane is None else lane
    owner = f"{user}@{checkout}#{run_lane}" if run_lane > 0 else f"{user}@{checkout}"
    return DatabaseNames(f"lwt_{_short_hash(owner)}_{schema}")


def server_url(environ: Mapping[str, str] | None = None) -> str:
    """``LW_TEST_DATABASE_URL``, the maintenance database of the test Postgres.

    A missing value fails, never skips.
    """
    env = os.environ if environ is None else environ
    url = env.get("LW_TEST_DATABASE_URL")
    if not url:
        raise LaunchwrightError(
            "testing.services",
            "LW_TEST_DATABASE_URL is not set. Run the tests with lw test: it starts the test "
            "Postgres that the installed modules need and sets the URL.",
        )
    return url


def database_url(url: str, name: str) -> str:
    """The URL of database ``name`` on the server of ``url``, with the test session settings.

    A SQLAlchemy scheme such as ``postgresql+psycopg://`` becomes ``postgresql://``.
    """
    parts = urlsplit(libpq_url(url))
    query = urlencode({"options": TEST_SESSION_OPTIONS}, quote_via=quote)
    return urlunsplit(parts._replace(path=f"/{name}", query=query))


def _ident(name: str) -> sql.Identifier:
    if not NAME.fullmatch(name):
        raise LaunchwrightError("db.testing.name", f'"{name}" is not a test database name.')
    return sql.Identifier(name)


@contextmanager
def _locked(url: str, name: str) -> Iterator[psycopg.Connection[tuple[object, ...]]]:
    """A connection that holds the advisory lock of ``name``. Other checkouts and workers wait."""
    try:
        conn = psycopg.connect(libpq_url(url), autocommit=True)
    except psycopg.OperationalError as error:
        raise LaunchwrightError(
            "testing.services",
            "Cannot connect to the test Postgres. "
            "Run lw test services up, then lw test services status.",
        ) from error
    with conn:
        conn.execute("select pg_advisory_lock(hashtext(%s))", (f"lwt:{name}",))
        try:
            yield conn
        finally:
            conn.execute("select pg_advisory_unlock(hashtext(%s))", (f"lwt:{name}",))


def _state(conn: psycopg.Connection[tuple[object, ...]], name: str) -> str:
    row = conn.execute(
        "select datistemplate from pg_database where datname = %s", (name,)
    ).fetchone()
    if row is None:
        return "missing"
    return "template" if row[0] else "plain"


def template_database(
    url: str,
    schema: str,
    *,
    checkout: str | None = None,
    build: Callable[[str], None] | None = None,
) -> str:
    """Give the template database of the user of ``url``, this checkout and ``schema``.

    The template is built when it is missing.

    The build runs under a Postgres advisory lock, so two processes build it once. The template
    is then marked ``datistemplate``. A template left half built by a crash is built again.
    The comment of the database names the checkout and the schema, for ``lw test gc``.
    """
    where = checkout or checkout_root()
    name = database_names(where, schema, database_user(url)).template
    with _locked(url, name) as conn:
        state = _state(conn, name)
        if state == "template":
            return name
        if state == "plain":
            # No FORCE: the test role cannot terminate an autovacuum worker; a plain drop stops it.
            conn.execute(sql.SQL("drop database {}").format(_ident(name)))
        conn.execute(sql.SQL("create database {}").format(_ident(name)))
        if build is not None:
            build(database_url(url, name))
        note = json.dumps({"checkout": where, "schema": schema}, separators=(",", ":"))
        conn.execute(
            sql.SQL("comment on database {} is {}").format(_ident(name), sql.Literal(note))
        )
        conn.execute(sql.SQL("alter database {} is_template true").format(_ident(name)))
    return name


def _clone(
    conn: psycopg.Connection[tuple[object, ...]],
    name: str,
    template: str,
    sleep: Callable[[float], None],
) -> None:
    """``create database ... template``. Postgres refuses it (SQLSTATE 55006) while another
    session reads the template, so the clone tries again after each wait of ``CLONE_WAITS``."""
    query = sql.SQL("create database {} template {}").format(_ident(name), _ident(template))
    for wait in (*CLONE_WAITS, None):
        try:
            conn.execute(query)
            return
        except psycopg.errors.ObjectInUse as error:
            if wait is None:
                raise LaunchwrightError(
                    "db.testing.template_busy",
                    f'Another session still reads the template "{template}". Find it in'
                    " pg_stat_activity and end it.",
                    context={"template": template},
                ) from error
            sleep(wait)


def worker_database(
    url: str,
    template: str,
    n: int | None = None,
    *,
    sleep: Callable[[float], None] = time.sleep,
) -> str:
    """The URL of the database of worker ``n`` (default: this worker), cloned when missing.

    ``sleep`` waits between two tries of the clone. A test gives its own.
    """
    name = re.sub(r"_tpl$", f"_w{worker_number() if n is None else n}", template)
    if name == template:
        raise LaunchwrightError("db.testing.name", f'"{template}" is not a template database name.')
    with _locked(url, template) as conn:
        if _state(conn, name) == "missing":
            _clone(conn, name, template, sleep)
            row = conn.execute(
                "select shobj_description(oid, 'pg_database') from pg_database where datname = %s",
                (template,),
            ).fetchone()
            if row is not None and row[0]:
                conn.execute(
                    sql.SQL("comment on database {} is {}").format(
                        _ident(name), sql.Literal(row[0])
                    )
                )
    return database_url(url, name)


def source_template(migrations: Path | None, *, batch: bool = False) -> tuple[str, str]:
    """The server URL and the template of ``migrations``, built when it is missing."""
    url = server_url()
    template = template_database(
        url,
        schema_hash(migrations),
        build=lambda target: apply_migrations(target, migrations, batch=batch),
    )
    return url, template


def source_database(migrations: Path | None, *, batch: bool = False) -> str:
    """The worker database of ``migrations``: the template of the schema, then this worker clone."""
    url, template = source_template(migrations, batch=batch)
    return worker_database(url, template)


@contextmanager
def fresh_clone(
    url: str, template: str, *, sleep: Callable[[float], None] = time.sleep
) -> Iterator[str]:
    """A new clone ``<template prefix>_f<8 hex>`` of ``template`` for one test. Gives its URL.

    The block owns it: no other test or worker sees it, and it is dropped when the block ends.
    The drop has no FORCE, as in ``template_database``: close each session of the block before
    it ends, or the drop fails after 5 s with "is being accessed by other users".
    """
    if not template.endswith("_tpl"):
        raise LaunchwrightError("db.testing.name", f'"{template}" is not a template database name.')
    name = f"{template.removesuffix('_tpl')}_f{secrets.token_hex(4)}"
    with _locked(url, template) as conn:
        _clone(conn, name, template, sleep)
    try:
        yield database_url(url, name)
    finally:
        with psycopg.connect(libpq_url(url), autocommit=True) as conn:
            conn.execute(sql.SQL("drop database if exists {}").format(_ident(name)))


_DEFINITION = """
select 'relation ' || c.relkind::text || ' ' || n.nspname || '.' || c.relname
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r', 'p', 'v', 'm', 'i', 'S', 'f') and n.nspname not like 'pg\\_%'
   and n.nspname <> 'information_schema'
union all
select 'column ' || n.nspname || '.' || c.relname || '.' || a.attname || ' '
       || format_type(a.atttypid, a.atttypmod)
       || case when a.attnotnull then ' not null' else '' end
       || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
  from pg_attribute a join pg_class c on c.oid = a.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
 where a.attnum > 0 and not a.attisdropped and c.relkind in ('r', 'p', 'v', 'm', 'f')
   and n.nspname not like 'pg\\_%' and n.nspname <> 'information_schema'
union all
select 'constraint ' || n.nspname || '.' || c.relname || '.' || k.conname || ' '
       || pg_get_constraintdef(k.oid)
  from pg_constraint k join pg_class c on c.oid = k.conrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname not like 'pg\\_%' and n.nspname <> 'information_schema'
union all
select 'function ' || n.nspname || '.' || p.proname
       || '(' || pg_get_function_identity_arguments(p.oid) || ')'
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname not like 'pg\\_%' and n.nspname <> 'information_schema'
union all
select 'trigger ' || n.nspname || '.' || c.relname || '.' || t.tgname
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where not t.tgisinternal
union all
select 'type ' || n.nspname || '.' || t.typname
  from pg_type t join pg_namespace n on n.oid = t.typnamespace
 where t.typtype in ('e', 'd') and n.nspname not like 'pg\\_%'
   and n.nspname <> 'information_schema'
"""
"""One line per relation, column, constraint, function, trigger, enum and domain of the user
schemas. ``pg_catalog``, ``pg_toast`` and ``information_schema`` stay out."""


def schema_definition(url: str) -> frozenset[str]:
    """The definition of the database of ``url``: the lines of ``_DEFINITION``."""
    with psycopg.connect(libpq_url(url), autocommit=True) as conn:
        return frozenset(str(row[0]) for row in conn.execute(_DEFINITION.encode()))


def definition_unchanged(url: str, before: frozenset[str]) -> None:
    """Raise ``db.testing.definition_changed`` when the definition of ``url`` differs from
    ``before``. The message names each removed (``-``) and added (``+``) line, 20 at most."""
    after = schema_definition(url)
    if after == before:
        return
    lines = [f"- {line}" for line in sorted(before - after)]
    lines += [f"+ {line}" for line in sorted(after - before)]
    raise LaunchwrightError(
        "db.testing.definition_changed",
        "The test changed the definition of the worker database, so later tests see another"
        " schema. Use the fresh_database fixture for a test that changes the schema:\n"
        + "\n".join(lines[:20]),
        context={"changes": lines},
    )


_clean: set[str] = set()
"""The worker databases that hold no committed row of a test, in this process."""


def clean_before_rollback(url: str) -> None:
    """Truncate the worker database once before the first ``db`` test of this process.

    A ``committed_db`` test leaves its rows (truncate before, not after), and a
    run before this one can too. After that, each ``db`` test rolls back and leaves nothing.
    """
    if url not in _clean:
        truncate_filled(url)
        _clean.add(url)


def mark_committed(url: str) -> None:
    """Record that a test commits rows in the worker database, so the next ``db`` test cleans it."""
    _clean.discard(url)


def truncate_filled(url: str) -> list[str]:
    """Truncate the tables of ``public`` that hold rows, and reset the used sequences.

    The table of applied migrations stays. Return the truncated table names.
    """
    with psycopg.connect(libpq_url(url), autocommit=True) as conn:
        conn.execute(
            "select setval(format('%I.%I', schemaname, sequencename), start_value, false)"
            " from pg_sequences where schemaname = 'public' and last_value is not null"
        )
        tables = [
            str(row[0])
            for row in conn.execute(
                "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace"
                " where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> %s"
                " order by c.relname",
                (MIGRATIONS_TABLE,),
            )
        ]
        if not tables:
            return []
        probes = sql.SQL(" union all ").join(
            sql.SQL("select {} where exists (select 1 from {})").format(
                sql.Literal(t), sql.Identifier(t)
            )
            for t in tables
        )
        filled = [str(row[0]) for row in conn.execute(probes)]
        if filled:
            conn.execute(
                sql.SQL("truncate {} restart identity cascade").format(
                    sql.SQL(", ").join(sql.Identifier(t) for t in filled)
                )
            )
    return filled

import secrets
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from launchwright.db.testing import (
    apply_migrations,
    database_names,
    database_user,
    definition_unchanged,
    fresh_clone,
    schema_definition,
    schema_hash,
    server_url,
    template_database,
    worker_database,
)
from launchwright.kernel import LaunchwrightError

CHILD = Path(__file__).parents[2] / "support" / "build_template.py"
FIXTURE = Path(__file__).parents[4] / "fixtures" / "migrations"


def query(url: str, text: str, *params: object) -> list[tuple[object, ...]]:
    with psycopg.connect(url, autocommit=True) as conn:
        cursor = conn.execute(text, params)
        return list(cursor.fetchall()) if cursor.description else []


@pytest.fixture
def made(tmp_path: Path) -> Iterator[tuple[str, str, str, list[str]]]:
    """The server URL, a fresh schema hash, a checkout path and the databases to drop after.

    The drop has no ``with (force)``: the test role is no superuser, and FORCE refuses with
    "permission denied to terminate process" when an autovacuum worker is in the database. A plain
    drop stops autovacuum workers and waits up to 5 s for the closed sessions of the test to exit.
    """
    url = server_url()
    drop: list[str] = []
    yield url, secrets.token_hex(4), str(tmp_path), drop
    for name in drop:
        if query(url, "select 1 from pg_database where datname = %s", name):
            query(url, f'alter database "{name}" is_template false')
            query(url, f'drop database "{name}"')


@pytest.fixture
def other_role() -> Iterator[tuple[str, str, list[str]]]:
    """A second login role with CREATEDB, as a second workspace of one host has.

    Gives the role, its URL and the databases to drop after the test. The role drops each one
    that it owns, without FORCE as in ``made``, then the server URL drops the role.
    """
    url = server_url()
    role = f"lwt_role_{secrets.token_hex(4)}"
    password = secrets.token_hex(12)
    query(url, f"create role \"{role}\" login createdb password '{password}'")
    parts = urlsplit(url)
    host = parts.netloc.rpartition("@")[2]
    role_url = urlunsplit(parts._replace(netloc=f"{role}:{password}@{host}"))
    drop: list[str] = []
    yield role, role_url, drop
    owned = "select 1 from pg_database where datname = %s and pg_get_userbyid(datdba) = %s"
    for name in drop:
        if query(url, owned, name, role):
            query(role_url, f'alter database "{name}" is_template false')
            query(role_url, f'drop database "{name}"')
    query(url, f'drop role "{role}"')


def test_builds_a_template_of_its_own_for_a_second_role_on_one_checkout(
    made: tuple[str, str, str, list[str]],
    other_role: tuple[str, str, list[str]],
) -> None:
    url, schema, checkout, drop = made
    role, role_url, role_drop = other_role
    first = database_names(checkout, schema, database_user(url))
    second = database_names(checkout, schema, role)
    drop.append(first.template)
    role_drop.extend([second.worker(1), second.template])

    def build(template_url: str) -> None:
        query(template_url, 'create table "items" ("id" serial primary key, "name" text)')

    assert template_database(url, schema, checkout=checkout, build=build) == first.template
    assert template_database(role_url, schema, checkout=checkout, build=build) == second.template
    owner = "select pg_get_userbyid(datdba) from pg_database where datname = %s"
    assert query(url, owner, second.template) == [(role,)]
    worker = worker_database(role_url, second.template, 1)
    query(worker, "insert into items (name) values ('second')")
    assert query(worker, "select name from items") == [("second",)]


def test_builds_one_template_under_the_advisory_lock(
    made: tuple[str, str, str, list[str]],
) -> None:
    url, schema, checkout, drop = made
    drop.append(database_names(checkout, schema, database_user(url)).template)
    args = [sys.executable, str(CHILD), url, schema, checkout]
    children = [subprocess.Popen(args, stdout=subprocess.PIPE, text=True) for _ in range(2)]
    outputs = [child.communicate()[0] for child in children]
    assert [child.returncode for child in children] == [0, 0]
    assert "".join(outputs).splitlines().count("build") == 1
    template = database_names(checkout, schema, database_user(url)).template
    assert query(url, "select datistemplate from pg_database where datname = %s", template) == [
        (True,)
    ]


def test_creates_one_database_per_worker_from_the_template(
    made: tuple[str, str, str, list[str]],
) -> None:
    url, schema, checkout, drop = made
    names = database_names(checkout, schema, database_user(url))
    drop.extend([names.worker(1), names.worker(2), names.template])

    def build(template_url: str) -> None:
        query(template_url, 'create table "items" ("id" serial primary key, "name" text)')

    template = template_database(url, schema, checkout=checkout, build=build)
    one = worker_database(url, template, 1)
    two = worker_database(url, template, 2)
    assert template == names.template
    assert one.split("?")[0].endswith(f"/{names.worker(1)}")
    query(one, "insert into items (name) values ('w1')")
    assert query(one, "select name from items") == [("w1",)]
    assert query(two, "select name from items") == []
    assert worker_database(url, template, 1) == one


def test_sets_lock_timeout_and_idle_in_transaction_session_timeout(
    made: tuple[str, str, str, list[str]],
) -> None:
    url, schema, checkout, drop = made
    names = database_names(checkout, schema, database_user(url))
    drop.extend([names.worker(1), names.template])
    worker = worker_database(url, template_database(url, schema, checkout=checkout), 1)
    assert query(worker, "show lock_timeout") == [("15s",)]
    assert query(worker, "show idle_in_transaction_session_timeout") == [("1min",)]


def test_hashes_the_migrations_as_the_typescript_side_does() -> None:
    assert schema_hash(FIXTURE) == "78d1a974"
    assert schema_hash(None) == "e3b0c442"


def test_clones_the_template_again_after_another_session_leaves_it(
    made: tuple[str, str, str, list[str]],
) -> None:
    url, schema, checkout, drop = made
    names = database_names(checkout, schema, database_user(url))
    drop.extend([names.worker(1), names.template])
    template = template_database(url, schema, checkout=checkout)
    reader = psycopg.connect(worker_url_of(url, template), autocommit=True)
    waits: list[float] = []

    def leave(seconds: float) -> None:
        waits.append(seconds)
        reader.close()

    worker = worker_database(url, template, 1, sleep=leave)
    assert (len(waits), query(worker, "select 1")) == (1, [(1,)])


def worker_url_of(url: str, name: str) -> str:
    return urlunsplit(urlsplit(url)._replace(path=f"/{name}"))


@pytest.mark.parametrize(("batch", "transactions"), [(True, 2), (False, 1)])
def test_applies_one_transaction_per_file_only_with_batch(
    made: tuple[str, str, str, list[str]], tmp_path: Path, batch: bool, transactions: int
) -> None:
    url, schema, checkout, drop = made
    drop.append(database_names(checkout, schema, database_user(url)).template)
    (tmp_path / "0001_a.sql").write_text(
        "create table tx_seen (tx xid8);\n--> statement-breakpoint\n"
        "insert into tx_seen values (pg_current_xact_id());\n"
    )
    (tmp_path / "0002_b.sql").write_text("insert into tx_seen values (pg_current_xact_id());\n")

    def build(target: str) -> None:
        apply_migrations(target, tmp_path, batch=batch)

    template = template_database(url, schema, checkout=checkout, build=build)
    seen = query(worker_url_of(url, template), "select count(distinct tx::text) from tx_seen")
    applied = query(worker_url_of(url, template), "select name from db_migrations order by name")
    assert (seen, applied) == ([(transactions,)], [("0001_a.sql",), ("0002_b.sql",)])


@pytest.mark.parametrize("batch", [True, False])
def test_runs_a_no_transaction_file_statement_by_statement(
    made: tuple[str, str, str, list[str]], tmp_path: Path, batch: bool
) -> None:
    url, schema, checkout, drop = made
    drop.append(database_names(checkout, schema, database_user(url)).template)
    (tmp_path / "0001_a.sql").write_text("create table spots (id int);\n")
    (tmp_path / "0002_b.sql").write_text(
        "-- lw:no-transaction\n"
        "create index concurrently spots_a on spots (id);\n--> statement-breakpoint\n"
        "create index concurrently spots_b on spots (id);\n"
    )

    def build(target: str) -> None:
        apply_migrations(target, tmp_path, batch=batch)

    template = template_database(url, schema, checkout=checkout, build=build)
    made_indexes = query(
        worker_url_of(url, template),
        "select indexname from pg_indexes where tablename = 'spots' order by indexname",
    )
    applied = query(worker_url_of(url, template), "select name from db_migrations order by name")
    assert made_indexes == [("spots_a",), ("spots_b",)]
    assert applied == [("0001_a.sql",), ("0002_b.sql",)]


def test_gives_a_fresh_clone_of_its_own_and_drops_it_after_the_block(
    made: tuple[str, str, str, list[str]],
) -> None:
    url, schema, checkout, drop = made
    names = database_names(checkout, schema, database_user(url))
    drop.append(names.template)

    def build(target: str) -> None:
        apply_migrations(target, FIXTURE)

    template = template_database(url, schema, checkout=checkout, build=build)
    with fresh_clone(url, template) as first, fresh_clone(url, template) as second:
        query(first, "insert into items (name) values ('first')")
        assert query(second, "select name from items") == []
        name = urlsplit(first).path.lstrip("/")
        assert name.startswith(f"{names.template.removesuffix('_tpl')}_f")
    assert query(url, "select 1 from pg_database where datname = %s", name) == []


def test_names_each_object_that_a_test_added_to_the_definition(
    made: tuple[str, str, str, list[str]],
) -> None:
    url, schema, checkout, drop = made
    drop.append(database_names(checkout, schema, database_user(url)).template)
    template = template_database(url, schema, checkout=checkout)
    with fresh_clone(url, template) as fresh:
        before = schema_definition(fresh)
        definition_unchanged(fresh, before)
        query(fresh, "create table extra (id int not null)")
        with pytest.raises(LaunchwrightError) as caught:
            definition_unchanged(fresh, before)
    assert caught.value.code == "db.testing.definition_changed"
    assert caught.value.context["changes"] == [
        "+ column public.extra.id integer not null",
        "+ relation r public.extra",
    ]

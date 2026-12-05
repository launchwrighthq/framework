import uuid
from collections.abc import Iterator
from urllib.parse import urlencode, urlsplit, urlunsplit

import psycopg
import pytest
import sqlalchemy as sa
from launchwright.db import DbSettings, create_engine, create_sync_engine, sync_session
from launchwright.db.testing import SyncCommittedDb
from sqlalchemy import orm
from sqlalchemy.pool import NullPool


def bodies(url: str) -> list[str]:
    with psycopg.connect(url) as conn:
        return [str(r[0]) for r in conn.execute("select body from notes order by id")]


def test_sync_session_commits_when_the_block_ends(sync_committed_db: SyncCommittedDb) -> None:
    with sync_session(sync_committed_db.engine) as s:
        s.execute(sa.text("insert into notes (body) values ('kept')"))
    assert bodies(sync_committed_db.url) == ["kept"]


def insert_then_fail(engine: sa.Engine) -> None:
    with sync_session(engine) as s:
        s.execute(sa.text("insert into notes (body) values ('undone')"))
        raise LookupError("stop")


def test_sync_session_rolls_back_on_an_error(sync_committed_db: SyncCommittedDb) -> None:
    with pytest.raises(LookupError):
        insert_then_fail(sync_committed_db.engine)
    assert bodies(sync_committed_db.url) == []


def test_sync_session_keeps_values_after_commit_as_the_async_one(
    sync_committed_db: SyncCommittedDb,
) -> None:
    with sync_session(sync_committed_db.engine) as s:
        assert s.expire_on_commit is False


@pytest.fixture
def schema(db_url: str) -> Iterator[str]:
    """A new schema name. The schema is dropped after the test."""
    name = f"lwdb_py_{uuid.uuid4().hex[:12]}"
    yield name
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute(f'drop schema if exists "{name}" cascade'.encode())


@pytest.fixture
def schema_engine(db_url: str, schema: str) -> Iterator[sa.Engine]:
    engine = create_sync_engine(DbSettings.model_validate({"url": db_url, "schema": schema}))
    yield engine
    engine.dispose()


def test_sync_engine_uses_the_schema_as_search_path(schema_engine: sa.Engine, schema: str) -> None:
    with schema_engine.begin() as conn:
        path = conn.execute(sa.text("show search_path")).scalar_one()
        conn.execute(sa.text(f'create schema "{schema}"'))
        conn.execute(sa.text("create table lwdb_sync_notes (id int)"))
        query = (
            "select table_schema from information_schema.tables"
            " where table_name = 'lwdb_sync_notes'"
        )
        where = conn.execute(sa.text(query)).scalars().all()
    assert path == schema
    assert where == [schema]


@pytest.fixture
def timeout_engine(db_url: str, schema: str) -> Iterator[sa.Engine]:
    settings = DbSettings.model_validate({"url": db_url, "schema": schema})
    options = {"connect_args": {"options": "-c statement_timeout=4321"}}
    engine = create_sync_engine(settings, **options)
    yield engine
    engine.dispose()


def test_keeps_the_options_of_connect_args_beside_the_schema(
    timeout_engine: sa.Engine, schema: str
) -> None:
    with timeout_engine.connect() as conn:
        path = conn.execute(sa.text("show search_path")).scalar_one()
        limit = conn.execute(sa.text("show statement_timeout")).scalar_one()
    assert (path, limit) == (schema, "4321ms")


class MarkedSession(orm.Session):
    """A session class that ``sync_session`` takes in place of ``orm.Session``."""


def test_sync_session_opens_the_given_session_class(sync_committed_db: SyncCommittedDb) -> None:
    with sync_session(sync_committed_db.engine, session_class=MarkedSession) as s:
        s.execute(sa.text("insert into notes (body) values ('marked')"))
        assert isinstance(s, MarkedSession)
    assert bodies(sync_committed_db.url) == ["marked"]


SESSION = {
    "statementTimeoutMs": 4321,
    "lockTimeoutMs": 2500,
    "idleInTransactionTimeoutMs": 7000,
    "applicationName": "lw-session-test",
}
SHOWN = ["4321ms", "2500ms", "7s", "lw-session-test", "5MB", "70MB"]
SHOW = (
    "select current_setting('statement_timeout'), current_setting('lock_timeout'),"
    " current_setting('idle_in_transaction_session_timeout'), current_setting('application_name'),"
    " current_setting('work_mem'), current_setting('maintenance_work_mem')"
)


def with_work_mem(url: str) -> str:
    """``url`` with its own ``options`` of ``-c work_mem=5MB`` and its own ``application_name``,
    which the session setting replaces."""
    query = urlencode({"options": "-c work_mem=5MB", "application_name": "from-url"})
    return urlunsplit(urlsplit(url)._replace(query=query))


def session_settings(db_url: str) -> DbSettings:
    return DbSettings.model_validate({"url": with_work_mem(db_url), "session": SESSION})


CALLER = {"connect_args": {"options": "-c maintenance_work_mem=70MB"}}


def test_sync_engine_sends_the_session_settings_beside_the_url_and_caller_options(
    db_url: str,
) -> None:
    engine = create_sync_engine(session_settings(db_url), poolclass=NullPool, **CALLER)
    try:
        with engine.connect() as conn:
            shown = list(conn.execute(sa.text(SHOW)).one())
    finally:
        engine.dispose()
    assert shown == SHOWN


async def test_async_engine_sends_the_same_session_settings(db_url: str) -> None:
    settings = session_settings(db_url)
    engine = create_engine(settings.url, session=settings.session, poolclass=NullPool, **CALLER)
    try:
        async with engine.connect() as conn:
            shown = list((await conn.execute(sa.text(SHOW))).one())
    finally:
        await engine.dispose()
    assert shown == SHOWN


def test_sync_engine_sends_the_timeout_defaults_of_the_ts_pool(db_url: str) -> None:
    engine = create_sync_engine(DbSettings(url=db_url), poolclass=NullPool)
    try:
        with engine.connect() as conn:
            shown = list(conn.execute(sa.text(DEFAULTS_SHOW)).one())
    finally:
        engine.dispose()
    assert shown == ["30s", "1min"]


DEFAULTS_SHOW = (
    "select current_setting('statement_timeout'),"
    " current_setting('idle_in_transaction_session_timeout')"
)

"""The pytest fixtures of launchwright-db, loaded through the ``pytest11`` entry point.

``db`` gives a session in an outer transaction that rolls back after the test. ``committed_db``
gives the worker database with real commits, after a truncation of the tables with rows.
``sync_db`` and ``sync_committed_db`` are the same fixtures for sync code.
``sync_db`` gives a session factory of the class of ``db_session_class``.
``fresh_database`` gives a database of its own for a test that changes the schema, and
``definition_unchanged`` fails a test that changes the schema of the worker database.
A project or module overrides ``db_migrations`` in its ``conftest.py`` to name its migrations.
``db_session_class`` and ``db_batch_template`` read the ``db`` section of ``contracts/apps.json``
of the project, and a ``conftest.py`` can override them too.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from pathlib import Path

import pytest
from launchwright.db.services.engine import create_engine, create_sync_engine
from launchwright.db.settings import DbSettings
from launchwright.db.testing.contract import contract_batch_template, contract_session_class
from launchwright.db.testing.sessions import SyncSessions
from launchwright.db.testing.template import (
    CommittedDb,
    SyncCommittedDb,
    clean_before_rollback,
    fresh_clone,
    mark_committed,
    schema_definition,
    source_database,
    source_template,
    truncate_filled,
)
from launchwright.db.testing.template import definition_unchanged as check_definition
from sqlalchemy import orm
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.pool import NullPool


@pytest.fixture(scope="session")
def db_migrations() -> Path | None:
    """The migration folder of the test databases. ``None`` gives an empty schema."""
    return None


@pytest.fixture(scope="session")
def db_batch_template(pytestconfig: pytest.Config) -> bool:
    """``db.testing.batchTemplate``: True builds the template with one transaction per file.

    The default is the value in ``contracts/apps.json`` of the project of the pytest root."""
    return contract_batch_template(pytestconfig.rootpath)


@pytest.fixture(scope="module")
def db_url(db_migrations: Path | None, db_batch_template: bool) -> str:
    """The URL of this worker's database, cloned from the template of ``db_migrations``.

    The scope is the test file. A session value keeps the migrations of the first file that
    asks for it, and a ``conftest.py`` of a later file then cannot override ``db_migrations``.
    """
    return source_database(db_migrations, batch=db_batch_template)


@pytest.fixture
def fresh_database(db_migrations: Path | None, db_batch_template: bool) -> Iterator[str]:
    """The URL of a new database of this test only, cloned from the template of
    ``db_migrations``, with real commits. It is dropped after the test, so the test may change
    the schema."""
    url, template = source_template(db_migrations, batch=db_batch_template)
    with fresh_clone(url, template) as fresh:
        yield fresh


@pytest.fixture
def definition_unchanged(db_url: str) -> Iterator[None]:
    """Fail the test at teardown with ``db.testing.definition_changed`` when it changed the
    definition of the worker database. Request it, or make it autouse in a ``conftest.py``."""
    before = schema_definition(db_url)
    yield
    check_definition(db_url, before)


@pytest.fixture
async def db(db_url: str) -> AsyncIterator[AsyncSession]:
    """A session in an outer transaction that rolls back after the test.

    ``commit()`` and ``begin()`` in the code under test work on savepoints.
    """
    clean_before_rollback(db_url)
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        async with engine.connect() as conn:
            outer = await conn.begin()
            session = AsyncSession(
                bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False
            )
            try:
                yield session
            finally:
                await session.close()
                await outer.rollback()
    finally:
        await engine.dispose()


@pytest.fixture
async def committed_db(db_url: str) -> AsyncIterator[CommittedDb]:
    """The worker database with real commits. The tables with rows are truncated before the test."""
    truncate_filled(db_url)
    mark_committed(db_url)
    engine = create_engine(db_url, poolclass=NullPool)
    try:
        yield CommittedDb(db_url, engine)
    finally:
        await engine.dispose()


@pytest.fixture(scope="session")
def db_session_class(pytestconfig: pytest.Config) -> type[orm.Session]:
    """The session class of ``sync_db``: the class of ``db.python.sessionClass`` in
    ``contracts/apps.json`` of the project of the pytest root, else ``orm.Session``."""
    return contract_session_class(pytestconfig.rootpath)


@pytest.fixture
def sync_db(db_url: str, db_session_class: type[orm.Session]) -> Iterator[SyncSessions]:
    """A factory of sync sessions in one outer transaction that rolls back after the test.

    Each call gives a new ``db_session_class`` session on the test connection. ``commit()`` and
    ``begin()`` in the code under test work on savepoints.
    """
    clean_before_rollback(db_url)
    engine = create_sync_engine(DbSettings(url=db_url), poolclass=NullPool)
    try:
        with engine.connect() as conn:
            outer = conn.begin()
            sessions = SyncSessions(conn, db_session_class)
            try:
                yield sessions
            finally:
                sessions.close()
                outer.rollback()
    finally:
        engine.dispose()


@pytest.fixture
def sync_committed_db(db_url: str) -> Iterator[SyncCommittedDb]:
    """The worker database with real commits and a sync engine, after the same truncation."""
    truncate_filled(db_url)
    mark_committed(db_url)
    engine = create_sync_engine(DbSettings(url=db_url), poolclass=NullPool)
    try:
        yield SyncCommittedDb(db_url, engine)
    finally:
        engine.dispose()

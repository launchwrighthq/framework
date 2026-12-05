import psycopg
import pytest
from launchwright.db.testing import CommittedDb, SyncCommittedDb, SyncSessions
from sqlalchemy import orm, text
from sqlalchemy.ext.asyncio import AsyncSession


async def names(db: AsyncSession) -> list[str]:
    return list((await db.execute(text("select name from items order by name"))).scalars())


# Rollback check: both tests insert the same unique name. Without a rollback, the second fails.
async def test_rolls_back_a_row_before_the_next_test(db: AsyncSession) -> None:
    await db.execute(text("insert into items (name) values ('first')"))
    assert await names(db) == ["first"]


async def test_starts_the_next_test_without_the_row_of_the_last_one(db: AsyncSession) -> None:
    await db.execute(text("insert into items (name) values ('first')"))
    await db.commit()
    assert await names(db) == ["first"]


async def test_gives_a_savepoint_to_code_that_opens_a_transaction(db: AsyncSession) -> None:
    await db.execute(text("insert into items (name) values ('outer')"))
    await db.commit()
    nested = await db.begin_nested()
    await db.execute(text("insert into items (name) values ('undone')"))
    await nested.rollback()
    assert await names(db) == ["outer"]


async def test_sets_the_session_timeouts_on_the_db_fixture(db: AsyncSession) -> None:
    assert (await db.execute(text("show lock_timeout"))).scalar() == "15s"


# Both tests commit the same row. Each one sees only its own row with id 1: the truncation runs
# before the test and resets the sequence.
def committed_rows(url: str) -> list[tuple[object, ...]]:
    with psycopg.connect(url) as conn:
        return list(conn.execute("select id, name from items order by id").fetchall())


async def test_truncates_tables_with_rows_before_a_committed_test(
    committed_db: CommittedDb,
) -> None:
    async with committed_db.engine.begin() as conn:
        await conn.execute(text("insert into items (name) values ('committed')"))
    assert committed_rows(committed_db.url) == [(1, "committed")]


async def test_resets_the_sequence_of_a_truncated_table(committed_db: CommittedDb) -> None:
    with psycopg.connect(committed_db.url) as conn:
        conn.execute("insert into items (name) values ('committed')")
    assert committed_rows(committed_db.url) == [(1, "committed")]


def sync_names(db: orm.Session) -> list[str]:
    return list(db.execute(text("select name from items order by name")).scalars())


# The sync forms. Both tests insert the same unique name: without a rollback, the second fails.
def test_sync_db_rolls_back_a_row_before_the_next_test(sync_db: SyncSessions) -> None:
    s = sync_db()
    s.execute(text("insert into items (name) values ('sync')"))
    assert sync_names(s) == ["sync"]


def test_sync_db_turns_a_commit_into_a_savepoint(sync_db: SyncSessions) -> None:
    s = sync_db()
    s.execute(text("insert into items (name) values ('sync')"))
    s.commit()
    nested = s.begin_nested()
    s.execute(text("insert into items (name) values ('undone')"))
    nested.rollback()
    assert sync_names(s) == ["sync"]


def test_sync_db_sets_the_session_timeouts(sync_db: SyncSessions) -> None:
    assert sync_db().execute(text("show lock_timeout")).scalar() == "15s"


def test_sync_committed_db_starts_from_truncated_tables(
    sync_committed_db: SyncCommittedDb,
) -> None:
    with sync_committed_db.engine.begin() as conn:
        conn.execute(text("insert into items (name) values ('committed')"))
    assert committed_rows(sync_committed_db.url) == [(1, "committed")]


def test_gives_a_fresh_database_with_the_schema_that_a_test_may_change(
    fresh_database: str, db_url: str
) -> None:
    assert fresh_database.split("?")[0] != db_url.split("?")[0]
    with psycopg.connect(fresh_database, autocommit=True) as conn:
        conn.execute("create table fresh_only (id int)")
        conn.execute("insert into items (name) values ('fresh')")
    assert committed_rows(fresh_database) == [(1, "fresh")]


@pytest.mark.usefixtures("definition_unchanged")
def test_passes_the_definition_check_for_a_test_that_only_commits_rows(
    sync_committed_db: SyncCommittedDb,
) -> None:
    with sync_committed_db.engine.begin() as conn:
        conn.execute(text("insert into items (name) values ('rows only')"))
    assert committed_rows(sync_committed_db.url) == [(1, "rows only")]

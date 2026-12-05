import pytest
import sqlalchemy as sa
from launchwright.db import sync_session
from launchwright.db.testing import SyncSessions
from sqlalchemy import event, orm, text

begun: list[orm.Session] = []


class GuardedSession(orm.Session):
    """A project session class with an ``after_begin`` listener."""


@event.listens_for(GuardedSession, "after_begin")
def record_begin(
    session: orm.Session, _transaction: orm.SessionTransaction, _conn: sa.Connection
) -> None:
    begun.append(session)


@pytest.fixture
def db_session_class() -> type[orm.Session]:
    return GuardedSession


@pytest.fixture(autouse=True)
def clear_begun() -> None:
    begun.clear()


def names(s: orm.Session) -> list[str]:
    return list(s.execute(text("select name from items order by name")).scalars())


def test_gives_a_session_of_the_project_class_that_runs_its_listener(
    sync_db: SyncSessions,
) -> None:
    s = sync_db()
    s.execute(text("select 1"))
    assert isinstance(s, GuardedSession)
    assert begun == [s]
    assert s.expire_on_commit is False


def test_gives_a_new_session_per_call_in_one_test_transaction(sync_db: SyncSessions) -> None:
    first, second = sync_db(), sync_db()
    first.execute(text("insert into items (name) values ('shared')"))
    first.commit()
    assert first is not second
    assert names(second) == ["shared"]


def test_sync_session_takes_the_factory_and_commits_in_a_savepoint(
    sync_db: SyncSessions,
) -> None:
    probe = sync_db()
    with sync_session(probe.connection(), factory=sync_db) as s:
        assert isinstance(s, GuardedSession)
        s.execute(text("insert into items (name) values ('block')"))
    assert names(probe) == ["block"]

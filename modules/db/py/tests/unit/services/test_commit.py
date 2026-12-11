"""The commit hook of ``launchwright.db`` on a sync ``Session`` of SQLite: no server needed."""

from collections.abc import Awaitable, Iterator

import pytest
import sqlalchemy as sa
from launchwright.db import after_commit
from sqlalchemy.orm import Session


@pytest.fixture
def session() -> Iterator[Session]:
    engine = sa.create_engine("sqlite://")
    with Session(engine) as found:
        yield found
    engine.dispose()


def test_keeps_one_pair_of_listeners_on_a_long_lived_session(session: Session) -> None:
    seen: list[int] = []
    for n in range(3):
        session.execute(sa.text("SELECT 1"))
        after_commit(session, lambda _committed, n=n: seen.append(n))
        session.commit()
    commits, rollbacks = session.dispatch.after_commit, session.dispatch.after_rollback
    assert (seen, len(commits), len(rollbacks)) == ([0, 1, 2], 1, 1)


def test_drops_every_pending_delivery_at_a_rollback(session: Session) -> None:
    seen: list[Awaitable[bool] | None] = []
    session.execute(sa.text("SELECT 1"))
    after_commit(session, seen.append)
    after_commit(session, seen.append)
    session.rollback()
    session.execute(sa.text("SELECT 1"))
    session.commit()
    assert seen == []


def test_gives_none_for_a_session_with_no_open_transaction(session: Session) -> None:
    assert after_commit(session, lambda _committed: None) is None

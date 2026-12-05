"""``after_commit`` runs an async step in a thread that runs no event loop."""

import logging
from collections.abc import Iterator

import pytest
import sqlalchemy as sa
from launchwright.queue.services.runner import after_commit
from sqlalchemy.orm import Session


@pytest.fixture
def session() -> Iterator[Session]:
    engine = sa.create_engine("sqlite://")
    with Session(engine) as found:
        found.execute(sa.text("SELECT 1"))
        yield found
    engine.dispose()


def test_runs_an_async_step_to_its_end_when_no_loop_runs(session: Session) -> None:
    done: list[str] = []

    async def wake() -> None:
        done.append("wake")

    after_commit(session, wake)
    session.commit()
    assert done == ["wake"]


def test_logs_an_async_step_that_fails_after_the_commit(
    session: Session, caplog: pytest.LogCaptureFixture
) -> None:
    async def wake() -> None:
        raise OSError("broker down")

    after_commit(session, wake)
    with caplog.at_level(logging.WARNING, logger="launchwright.queue"):
        session.commit()
    assert [r.getMessage() for r in caplog.records] == [
        "queue.after_commit.failed: OSError('broker down')"
    ]

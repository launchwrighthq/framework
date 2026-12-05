"""``bind_queue`` refuses a connection whose DBAPI driver is not psycopg 3."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from launchwright.queue.testing import bind_queue


@pytest.fixture
def sqlite() -> Iterator[sa.Connection]:
    engine = sa.create_engine("sqlite://")
    with engine.connect() as conn:
        yield conn
    engine.dispose()


def test_refuses_a_connection_that_is_not_psycopg(sqlite: sa.Connection) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        bind_queue(sqlite)
    assert caught.value.code == "queue.testing.bind"

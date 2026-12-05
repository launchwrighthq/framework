from typing import Any

import psycopg
import pytest
from launchwright.cache import DatabaseCacheDriver


class Refused(Exception):
    """Stops the call at the connect, so no Postgres is needed."""


async def test_connects_with_the_libpq_form_of_a_sqlalchemy_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[str] = []

    async def connect(url: str, **_: Any) -> psycopg.AsyncConnection[Any]:
        seen.append(url)
        raise Refused

    monkeypatch.setattr(psycopg.AsyncConnection, "connect", connect)
    driver = DatabaseCacheDriver({"url": "postgresql+psycopg://lw:lw@db.test:5432/app"})
    with pytest.raises(Refused):
        await driver.get("k")
    assert seen == ["postgresql://lw:lw@db.test:5432/app"]

"""scoped_read: the config limit of a quota item is read in the scope of the item."""

from collections.abc import Iterator

import pytest
from launchwright.config import ConfigReader
from launchwright.config.services.reader import parse_config_document
from launchwright.kernel import LaunchwrightError
from launchwright.ratelimit import QuotaItem
from launchwright.ratelimit.services.quota_config import scoped_read
from sqlalchemy.ext.asyncio import create_async_engine

DOCUMENT = {
    "version": 1,
    "entries": [
        {
            "key": "cap.xlsx",
            "module": "app",
            "scope": "global",
            "scopes": ["tenant", "account"],
            "schema": {"type": "integer"},
            "default": 7,
            "summary": "The daily export cap of xlsx files.",
        }
    ],
}


@pytest.fixture
def reader() -> Iterator[ConfigReader]:
    engine = create_async_engine("postgresql+psycopg://lw@127.0.0.1:1/none")
    yield ConfigReader(
        engine, parse_config_document(DOCUMENT), machine_id="m1", scopes=("account",)
    )
    engine.sync_engine.dispose()


def test_reads_the_value_in_force_for_the_scope_of_the_item(reader: ConfigReader) -> None:
    item = QuotaItem("exports", "a1", scope={"tenant": "t1", "account": "a1"})
    assert scoped_read(reader)("cap.xlsx", item) == 7


def test_refuses_a_scope_that_the_reader_does_not_know(reader: ConfigReader) -> None:
    item = QuotaItem("exports", "a1", scope={"planet": "p1"})
    with pytest.raises(LaunchwrightError) as info:
        scoped_read(reader)("cap.xlsx", item)
    assert info.value.code == "config.scope.invalid"

from collections.abc import Iterator
from pathlib import Path

import pytest
from launchwright.config import ConfigReader, load_config_document
from launchwright.db import create_engine
from launchwright.kernel import LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncEngine

DOCUMENT = Path(__file__).parents[4] / "fixtures" / "registry" / "document.json"


@pytest.fixture
def reader() -> Iterator[ConfigReader]:
    engine: AsyncEngine = create_engine("postgresql://u:p@127.0.0.1:1/x")
    yield ConfigReader(
        engine,
        load_config_document(DOCUMENT),
        machine_id="m1",
        precedence=("account", "group", "machine", "global"),
    )
    engine.sync_engine.dispose()


def test_for_scope_binds_the_tenant_and_the_custom_scope_ids(reader: ConfigReader) -> None:
    view = reader.for_scope(tenant="t1", account="a1", group=None)
    assert (view.tenant_id, view.scope_ids) == ("t1", {"account": "a1"})


def test_for_scope_takes_the_name_of_another_environment(reader: ConfigReader) -> None:
    assert reader.for_scope(environment="production").scope_ids == {"environment": "production"}


def test_for_scope_refuses_a_scope_that_the_reader_does_not_know(reader: ConfigReader) -> None:
    with pytest.raises(LaunchwrightError) as info:
        reader.for_scope(planet="p1")
    assert info.value.code == "config.scope.invalid"


def test_for_scope_reads_the_default_when_no_row_applies(reader: ConfigReader) -> None:
    key = "abuse.signup_limit_per_hour"
    assert reader.for_scope(account="a1").get(key) == reader.entry(key).default

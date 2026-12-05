import shutil
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from launchwright.db import DbProvider, DbSettings, async_url, create_engine
from launchwright.kernel import BootError, LaunchwrightError, make_container
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncEngine


def test_missing_url_fails_boot_and_names_the_key() -> None:
    with pytest.raises(BootError) as caught:
        make_container([DbProvider()], {"db": {"driver": "pg"}}, env_file=".env.production")
    assert caught.value.key == "db.url"
    assert "db.url" in str(caught.value)
    assert ".env.production" in str(caught.value)


async def test_provides_an_engine_for_the_url() -> None:
    container = make_container([DbProvider()], {"db": {"url": "postgresql://u:p@127.0.0.1:1/x"}})
    engine = await container.get(AsyncEngine)
    assert engine.url.drivername == "postgresql+psycopg"
    await container.close()


def test_schema_setting_defaults_to_public_and_refuses_a_quoted_name() -> None:
    url = "postgresql://h/d"
    assert DbSettings.model_validate({"url": url}).db_schema == "public"
    assert DbSettings.model_validate({"url": url, "schema": "run_a"}).db_schema == "run_a"
    with pytest.raises(ValidationError):
        DbSettings.model_validate({"url": url, "schema": "a;drop"})


async def test_schema_is_the_search_path_of_each_connection(db_url: str) -> None:
    schema = f"lwdb_py_{uuid.uuid4().hex[:12]}"
    engine = create_engine(db_url, schema=schema)
    try:
        async with engine.begin() as conn:
            path = (await conn.execute(sa.text("show search_path"))).scalar_one()
            await conn.execute(sa.text(f'create schema "{schema}"'))
            await conn.execute(sa.text("create table lwdb_notes (id int)"))
            query = (
                "select table_schema from information_schema.tables where table_name = 'lwdb_notes'"
            )
            where = (await conn.execute(sa.text(query))).scalars().all()
        assert path == schema
        assert where == [schema]
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text(f'drop schema if exists "{schema}" cascade'))
        await engine.dispose()


def test_async_url() -> None:
    assert async_url("postgres://a@h/d") == "postgresql+psycopg://a@h/d"
    assert async_url("postgresql://a@h/d") == "postgresql+psycopg://a@h/d"
    with pytest.raises(LaunchwrightError):
        async_url("mysql://a@h/d")


FIXTURE = Path(__file__).parents[3] / "fixtures" / "migrations" / "0001_items.sql"


@pytest.fixture
def migrations(tmp_path: Path) -> Path:
    """The fixture migration that the template applied, and one file that no database has."""
    shutil.copy(FIXTURE, tmp_path / FIXTURE.name)
    (tmp_path / "0002_more.sql").write_text("create table more_items (id int);\n")
    return tmp_path


def checked(url: str, folder: Path) -> dict[str, object]:
    return {"db": {"url": url, "migrations": str(folder), "python": {"checkMigrations": True}}}


def test_fails_boot_while_a_migration_is_pending(fresh_database: str, migrations: Path) -> None:
    with pytest.raises(BootError) as caught:
        make_container([DbProvider()], checked(fresh_database, migrations), announce=False)
    failure = caught.value
    assert (failure.code, failure.context) == (
        "db.migrations.pending",
        {"pending": ["0002_more.sql"]},
    )


async def test_boots_when_every_migration_is_applied(
    fresh_database: str, migrations: Path
) -> None:
    (migrations / "0002_more.sql").unlink()
    container = make_container([DbProvider()], checked(fresh_database, migrations), announce=False)
    await container.close()

import json
import sys
import types
from pathlib import Path

import pytest
import sqlalchemy as sa
from launchwright.db import DbProvider, DbSettings
from launchwright.kernel import (
    BootError,
    LaunchwrightError,
    SyncContainer,
    SyncRunner,
    make_container,
    make_sync_container,
)
from sqlalchemy import orm
from sqlalchemy.ext.asyncio import AsyncEngine

URL = "postgresql://u:p@127.0.0.1:1/x"


class ProjectSession(orm.Session):
    """The session class that ``db.python.sessionClass`` names."""


@pytest.fixture
def session_path(monkeypatch: pytest.MonkeyPatch) -> str:
    module = types.ModuleType("lwdb_provider_sessions")
    module.ProjectSession = ProjectSession  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, module.__name__, module)
    return f"{module.__name__}.ProjectSession"


async def test_provides_a_sync_engine_and_a_sessionmaker_of_the_configured_class(
    session_path: str,
) -> None:
    db = {"url": URL, "schema": "run_a", "python": {"sessionClass": session_path}}
    container = make_container([DbProvider()], {"db": db})
    try:
        engine = await container.get(sa.Engine)
        maker = await container.get(orm.sessionmaker[orm.Session])
        with maker() as s:
            assert isinstance(s, ProjectSession)
            assert s.expire_on_commit is False
            assert s.get_bind() is engine
        assert engine.url.drivername == "postgresql+psycopg"
        assert engine.dialect.is_async is False
    finally:
        await container.close()


async def test_gives_plain_sessions_without_a_session_class() -> None:
    container = make_container([DbProvider()], {"db": {"url": URL}})
    try:
        maker = await container.get(orm.sessionmaker[orm.Session])
        with maker() as s:
            assert isinstance(s, orm.Session)
            assert not isinstance(s, ProjectSession)
    finally:
        await container.close()


def write_apps(root: Path) -> None:
    apps = {"apps": {"worker": {"runtime": "python", "path": "apps/worker", "modules": ["db"]}}}
    (root / "contracts").mkdir()
    (root / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")


def sync_container(root: Path, db: dict[str, object]) -> SyncContainer:
    return make_sync_container(
        "worker",
        [DbProvider()],
        {"db": db, "kernel": {"sync": {"timeoutSeconds": 10}}},
        root=root,
        environ={},
        announce=False,
        runner=SyncRunner(),
    )


def test_lists_the_settings_engines_and_sessionmaker_for_the_container_start(
    tmp_path: Path, session_path: str
) -> None:
    write_apps(tmp_path)
    container = sync_container(tmp_path, {"url": URL, "python": {"sessionClass": session_path}})
    try:
        assert DbProvider.eager == (
            DbSettings,
            AsyncEngine,
            sa.Engine,
            orm.sessionmaker[orm.Session],
        )
    finally:
        container.close()


def test_fails_at_start_on_a_session_class_that_does_not_import(tmp_path: Path) -> None:
    write_apps(tmp_path)
    with pytest.raises(LaunchwrightError) as caught:
        sync_container(tmp_path, {"url": URL, "python": {"sessionClass": "lwdb_absent.Session"}})
    assert caught.value.code == "db.python.sessionClass"


def test_refuses_the_migration_check_without_a_migration_folder() -> None:
    db = {"url": URL, "python": {"checkMigrations": True}}
    with pytest.raises(BootError) as caught:
        make_container([DbProvider()], {"db": db}, environ={}, announce=False)
    failure = caught.value
    assert (failure.code, failure.key) == ("db.python.checkMigrations", "db.migrations")

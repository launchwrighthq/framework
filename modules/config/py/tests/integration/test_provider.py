import json
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
import sqlalchemy as sa
from launchwright.config import ConfigProvider, ConfigReader, ConfigSettings, config_key
from launchwright.db import DbProvider, async_url
from launchwright.kernel import (
    BootError,
    SyncContainer,
    SyncRunner,
    make_container,
    make_sync_container,
)
from sqlalchemy.pool import NullPool

DOCUMENT = Path(__file__).parents[3] / "fixtures" / "registry" / "document.json"


def test_bad_section_fails_boot_and_names_the_key_and_the_env_file() -> None:
    with pytest.raises(BootError) as caught:
        make_container(
            [DbProvider(), ConfigProvider()],
            {"db": {"url": "postgresql://u:p@127.0.0.1:1/x"}, "config": {"document": 3}},
            env_file=".env.production",
        )
    assert caught.value.key == "config.document"
    assert ".env.production" in str(caught.value)


async def test_provides_a_loaded_reader(db_url: str, table: str) -> None:
    container = make_container(
        [DbProvider(), ConfigProvider()],
        {
            "db": {"url": db_url},
            "config": {"document": str(DOCUMENT), "table": table, "machine_id": "box"},
        },
    )
    reader = await container.get(ConfigReader)
    assert reader.machine_id == "box"
    assert reader.get("feed.mode") == "safe"
    await container.close()


@pytest.mark.parametrize(
    ("section", "environment"), [({}, "staging"), ({"environment": "blue"}, "blue")]
)
async def test_takes_the_environment_of_the_env_file_or_of_the_setting(
    db_url: str, table: str, section: dict[str, str], environment: str
) -> None:
    container = make_container(
        [DbProvider(), ConfigProvider()],
        {
            "db": {"url": db_url},
            "config": {"document": str(DOCUMENT), "table": table, **section},
        },
        env_file=".env.staging",
    )
    reader = await container.get(ConfigReader)
    await container.close()
    assert reader.environment == environment


async def test_a_code_key_in_the_document_keeps_its_fallback(db_url: str, table: str) -> None:
    schema = {"type": "string", "enum": ["fast", "safe"], "description": "The feed ranking mode"}
    mode = config_key("feed.mode", schema, "The feed ranking mode", default="safe", fallback=fast)
    container = make_container(
        [DbProvider(), ConfigProvider(keys=[mode])],
        {"db": {"url": db_url}, "config": {"document": str(DOCUMENT), "table": table}},
    )
    reader = await container.get(ConfigReader)
    assert reader.get("feed.mode") == "fast"
    await container.close()


def fast(key: str) -> str:
    return "fast"


async def test_a_bad_document_fails_with_boot_error(db_url: str, tmp_path: Path) -> None:
    container = make_container(
        [DbProvider(), ConfigProvider()],
        {"db": {"url": db_url}, "config": {"document": str(tmp_path / "none.json")}},
    )
    with pytest.raises(BootError) as caught:
        await container.get(ConfigReader)
    assert caught.value.code == "config.document"
    await container.close()


def write_apps(root: Path) -> None:
    apps = {
        "apps": {
            "worker": {"runtime": "python", "path": "apps/worker", "modules": ["db", "config"]}
        }
    }
    (root / "contracts").mkdir()
    (root / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")


def sync_container(root: Path, db_url: str, config: dict[str, object]) -> SyncContainer:
    return make_sync_container(
        "worker",
        [DbProvider(), ConfigProvider()],
        {"db": {"url": db_url}, "config": config, "kernel": {"sync": {"timeoutSeconds": 30}}},
        root=root,
        environ={},
        announce=False,
        runner=SyncRunner(),
    )


def test_a_sync_container_fails_at_start_on_a_missing_document(tmp_path: Path, db_url: str) -> None:
    write_apps(tmp_path)
    with pytest.raises(BootError) as caught:
        sync_container(tmp_path, db_url, {"document": str(tmp_path / "none.json")})
    failure = caught.value
    assert (failure.code, failure.key) == ("config.document", "config.document")


@pytest.fixture
def sync_table(db_url: str) -> Iterator[str]:
    """An empty override table for a sync test. Dropped after the test."""
    name = f"lwcfg_sync_{uuid.uuid4().hex[:12]}"
    engine = sa.create_engine(async_url(db_url), poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f'create table "{name}" (key text not null, scope text not null, '
                "scope_id text not null default '', value jsonb not null, "
                "updated_by text not null, reason text not null, "
                "updated_at timestamptz not null default now(), "
                "primary key (key, scope, scope_id))"
            )
        )
    yield name
    with engine.begin() as conn:
        conn.execute(sa.text(f'drop table if exists "{name}"'))
    engine.dispose()


def test_a_sync_container_starts_with_a_loaded_reader(
    tmp_path: Path, db_url: str, sync_table: str
) -> None:
    write_apps(tmp_path)
    config = {"document": str(DOCUMENT), "table": sync_table, "machineId": "box", "listen": False}
    container = sync_container(tmp_path, db_url, config)
    try:
        assert ConfigProvider.eager == (ConfigSettings, ConfigReader)
        assert container.get(ConfigReader).machine_id == "box"
    finally:
        container.close()

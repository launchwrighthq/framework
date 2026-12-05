from typing import cast

import pytest
from launchwright.db import DbProvider
from launchwright.kernel import BootError, LaunchwrightError, make_container
from launchwright.rbac import (
    Permissions,
    RbacProvider,
    RbacReader,
    RbacTables,
    SyncRbacReader,
    build_permissions,
    build_role_ids,
)
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session


def test_named_tables_use_the_default_names_and_the_map() -> None:
    tables = RbacTables.named({"roles": "team_roles"})
    assert tables.roles.name == "team_roles"
    assert tables.role_permissions.name == "rbac_role_permissions"
    assert tables.user_roles.name == "rbac_user_roles"


def test_named_tables_refuse_an_unknown_key() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        RbacTables.named({"members": "x"})
    assert caught.value.code == "rbac.tables.unknown"


def test_from_snapshot_names_the_missing_tables() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        RbacTables.from_snapshot({})
    assert caught.value.code == "rbac.tables.missing"


def test_permissions_hold_their_leaves_and_the_owner_holds_all() -> None:
    held = Permissions(frozenset({"notes.read"}))
    assert "notes.read" in held
    assert "notes.write" not in held
    assert "notes.write" in Permissions(frozenset(), owner=True)


async def test_can_refuses_a_malformed_leaf() -> None:
    reader = RbacReader(cast(AsyncSession, None))
    with pytest.raises(LaunchwrightError) as caught:
        await reader.can("u1", "notes")
    assert caught.value.code == "rbac.permission.malformed"


def test_sync_can_refuses_a_malformed_leaf() -> None:
    reader = SyncRbacReader(cast(Session, None))
    with pytest.raises(LaunchwrightError) as caught:
        reader.can("u1", "notes")
    assert caught.value.code == "rbac.permission.malformed"


def test_builds_the_role_select_of_the_tenant_and_the_global_rows() -> None:
    tables = RbacTables.named()
    sql = str(build_role_ids(tables, "u1", "t1").compile(dialect=postgresql.dialect()))
    assert "rbac_user_roles.tenant_id IS NULL OR rbac_user_roles.tenant_id = " in sql
    assert "rbac_roles.tenant_id IS NULL OR rbac_roles.tenant_id = " in sql


def test_builds_the_global_role_select_with_no_tenant() -> None:
    sql = str(build_role_ids(RbacTables.named(), "u1", None).compile(dialect=postgresql.dialect()))
    assert "rbac_user_roles.tenant_id IS NULL AND rbac_roles.tenant_id IS NULL" in sql


def test_builds_the_permission_select_of_the_role_ids() -> None:
    query = build_permissions(RbacTables.named(), {"r1"})
    sql = str(query.compile(dialect=postgresql.dialect()))
    assert sql.startswith("SELECT rbac_role_permissions.permission")
    assert "rbac_role_permissions.role_id IN" in sql


def test_unknown_table_key_in_the_db_map_fails_boot() -> None:
    settings = {
        "db": {"url": "postgresql://u:p@127.0.0.1:1/x", "tables": {"rbac": {"grants": "x"}}}
    }
    with pytest.raises(BootError) as caught:
        make_container([DbProvider(), RbacProvider()], settings, env_file=".env.production")
    assert caught.value.code == "rbac.tables.unknown"
    assert ".env.production" in str(caught.value)


def test_missing_db_provider_fails_boot() -> None:
    with pytest.raises(BootError) as caught:
        make_container([RbacProvider()], {})
    assert caught.value.code == "kernel.provider.missing"


async def test_provides_tables_from_the_db_map() -> None:
    settings = {
        "db": {"url": "postgresql://u:p@127.0.0.1:1/x", "tables": {"rbac": {"roles": "team_roles"}}}
    }
    container = make_container([DbProvider(), RbacProvider()], settings)
    tables = await container.get(RbacTables)
    assert tables.roles.name == "team_roles"
    async with container() as request:
        reader = await request.get(RbacReader)
        assert reader.tables is tables
    await container.close()

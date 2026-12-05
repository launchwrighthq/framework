"""SyncRbacReader and RbacReader give the same leaves over the same rows."""

import uuid
from collections.abc import AsyncIterator, Iterator

import pytest
import sqlalchemy as sa
from launchwright.db import async_url, create_engine, session
from launchwright.rbac import OWNER_ROLE_ID, RbacReader, RbacTables, SyncRbacReader
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

TENANT_A = "0190f0f0-0000-7000-8000-00000000000a"
TENANT_B = "0190f0f0-0000-7000-8000-00000000000b"
EDITOR = "0190f0f0-0000-7000-8000-0000000000e1"
LOCAL = "0190f0f0-0000-7000-8000-0000000000e2"
KEYS = ("roles", "role_permissions", "user_roles")
ROLES = [
    {"id": OWNER_ROLE_ID, "tenant_id": None, "slug": "owner"},
    {"id": EDITOR, "tenant_id": None, "slug": "editor"},
    {"id": LOCAL, "tenant_id": TENANT_A, "slug": "local"},
]
GRANTS = [
    {"role_id": EDITOR, "permission": "notes.read"},
    {"role_id": EDITOR, "permission": "notes.write"},
    {"role_id": LOCAL, "permission": "notes.publish"},
]
ASSIGNMENTS = [
    ("u1", EDITOR, None),
    ("u1", LOCAL, TENANT_A),
    ("lead", EDITOR, TENANT_B),
    ("boss", OWNER_ROLE_ID, TENANT_A),
]
CASES = [
    (user, tenant)
    for user in ("u1", "lead", "boss", "nobody")
    for tenant in (None, TENANT_A, TENANT_B)
]


@pytest.fixture
def sync_engine(db_url: str) -> Iterator[sa.Engine]:
    engine = sa.create_engine(async_url(db_url), poolclass=NullPool)
    yield engine
    engine.dispose()


@pytest.fixture
async def async_engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(db_url, poolclass=NullPool)
    yield engine
    await engine.dispose()


@pytest.fixture
def tables(sync_engine: sa.Engine) -> Iterator[RbacTables]:
    """The three rbac tables under unique names, with the rows above. Dropped after the test."""
    suffix = uuid.uuid4().hex[:12]
    named = RbacTables.named({key: f"lwrbac_{key}_{suffix}" for key in KEYS})
    meta = named.roles.metadata
    meta.create_all(sync_engine)
    with sync_engine.begin() as conn:
        conn.execute(sa.insert(named.roles), ROLES)
        conn.execute(sa.insert(named.role_permissions), GRANTS)
        rows = [
            {"id": str(uuid.uuid4()), "user_id": user, "role_id": role, "tenant_id": tenant}
            for user, role, tenant in ASSIGNMENTS
        ]
        conn.execute(sa.insert(named.user_roles), rows)
    yield named
    meta.drop_all(sync_engine)


@pytest.fixture
def conn(sync_engine: sa.Engine, tables: RbacTables) -> Iterator[sa.Connection]:
    """A connection that closes before ``tables`` drops the tables it read."""
    with sync_engine.connect() as connection:
        yield connection


async def test_gives_the_leaves_of_the_async_reader(
    conn: sa.Connection, async_engine: AsyncEngine, tables: RbacTables
) -> None:
    sync_reader = SyncRbacReader(conn, tables)
    async with session(async_engine) as s:
        async_reader = RbacReader(s, tables)
        for user, tenant in CASES:
            held = await async_reader.permissions_of(user, tenant)
            assert sync_reader.permissions_of(user, tenant) == held, (user, tenant)


def test_reads_global_tenant_and_owner_assignments(conn: sa.Connection, tables: RbacTables) -> None:
    reader = SyncRbacReader(conn, tables)
    assert reader.can("u1", "notes.write", None)
    assert reader.can("u1", "notes.publish", TENANT_A)
    assert not reader.can("u1", "notes.publish", TENANT_B)
    assert reader.can("lead", "notes.read", TENANT_B)
    assert not reader.can("lead", "notes.read", TENANT_A)
    assert reader.can("boss", "anything.delete", TENANT_A)
    assert not reader.can("nobody", "notes.read", TENANT_A)

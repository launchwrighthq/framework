"""Fixtures of the config tests: an engine on the worker database, an override and an audit
table."""

import uuid
from collections.abc import AsyncIterator

import pytest
import sqlalchemy as sa
from launchwright.db import create_engine
from sqlalchemy.ext.asyncio import AsyncEngine

CREATE_OVERRIDES = """
create table "{name}" (
  key text not null, scope text not null, scope_id text not null default '',
  value jsonb not null, updated_by text not null, reason text not null,
  updated_at timestamp with time zone not null default now(),
  primary key (key, scope, scope_id)
)
"""

CREATE_AUDIT = """
create table "{name}" (
  id bigserial primary key, key text not null, scope text not null,
  scope_id text not null default '', old_value jsonb, new_value jsonb,
  updated_by text not null, reason text not null,
  created_at timestamp with time zone not null default now()
)
"""


@pytest.fixture
async def engine(db_url: str) -> AsyncIterator[AsyncEngine]:
    e = create_engine(db_url)
    yield e
    await e.dispose()


@pytest.fixture
async def table(engine: AsyncEngine) -> AsyncIterator[str]:
    """An empty override table under a unique name. Dropped after the test."""
    name = f"lwcfg_py_{uuid.uuid4().hex[:12]}"
    async with engine.begin() as conn:
        await conn.execute(sa.text(CREATE_OVERRIDES.format(name=name)))
    yield name
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'drop table if exists "{name}"'))


@pytest.fixture
async def audit(engine: AsyncEngine) -> AsyncIterator[str]:
    """An empty audit table under a unique name. Dropped after the test."""
    name = f"lwcfg_py_audit_{uuid.uuid4().hex[:12]}"
    async with engine.begin() as conn:
        await conn.execute(sa.text(CREATE_AUDIT.format(name=name)))
    yield name
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'drop table if exists "{name}"'))

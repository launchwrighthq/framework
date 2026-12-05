"""Fixtures of the lora tests."""

from __future__ import annotations

from collections.abc import AsyncIterator

import pytest
import sqlalchemy as sa
from launchwright.db import create_engine
from launchwright.lora import lora_table

from .support.pg import PgTable

TABLE = "lwl_catalog"


@pytest.fixture
async def pg_table(db_url: str) -> AsyncIterator[PgTable]:
    """A new catalog table on the worker database, made from the Python table definition."""
    engine = create_engine(db_url)
    metadata = sa.MetaData()
    lora_table(TABLE, metadata)
    async with engine.begin() as conn:
        await conn.execute(sa.text(f'DROP TABLE IF EXISTS "{TABLE}"'))
        await conn.run_sync(metadata.create_all)
    try:
        yield PgTable(engine, TABLE)
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text(f'DROP TABLE IF EXISTS "{TABLE}"'))
        await engine.dispose()

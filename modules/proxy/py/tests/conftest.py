"""Fixtures of the proxy tests."""

import pytest
from launchwright.db.testing import CommittedDb
from sqlalchemy.ext.asyncio import AsyncEngine

from .support.pool import create_tables


@pytest.fixture
async def pool_db(committed_db: CommittedDb) -> AsyncEngine:
    """The worker database with the pool tables, empty, and an engine with real commits."""
    await create_tables(committed_db.engine)
    return committed_db.engine

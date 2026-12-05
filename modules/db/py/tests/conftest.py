from pathlib import Path

import pytest


@pytest.fixture(scope="session")
def db_migrations() -> Path:
    """The migrations of the test databases of this module: the shared fixture folder."""
    return Path(__file__).parents[2] / "fixtures" / "migrations"

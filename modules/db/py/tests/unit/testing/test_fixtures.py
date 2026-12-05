import json

import pytest

pytest_plugins = ["pytester"]

DB_SECTION = {
    "python": {"sessionClass": "sqlalchemy.ext.horizontal_shard.ShardedSession"},
    "testing": {"batchTemplate": True},
}

READS_THE_CONTRACT = """
from sqlalchemy.ext.horizontal_shard import ShardedSession

def test_reads(db_session_class, db_batch_template):
    assert db_session_class is ShardedSession
    assert db_batch_template is True
"""

OVERRIDE = """
import pytest
from sqlalchemy import orm

@pytest.fixture(scope="session")
def db_session_class():
    return orm.Session

@pytest.fixture(scope="session")
def db_batch_template():
    return False
"""

KEEPS_THE_OVERRIDE = """
from sqlalchemy import orm

def test_reads(db_session_class, db_batch_template):
    assert db_session_class is orm.Session
    assert db_batch_template is False
"""


@pytest.fixture
def project(pytester: pytest.Pytester) -> pytest.Pytester:
    """A pytester folder that is a project with the db section in ``contracts/apps.json``."""
    (pytester.path / "launchwright.config.ts").write_text("export default {};\n", encoding="utf-8")
    (pytester.path / "contracts").mkdir()
    contract = {"apps": {}, "sections": {"db": DB_SECTION}}
    (pytester.path / "contracts" / "apps.json").write_text(json.dumps(contract), encoding="utf-8")
    return pytester


def test_gives_the_session_fixtures_the_db_section_of_the_project(
    project: pytest.Pytester,
) -> None:
    project.makepyfile(test_inner=READS_THE_CONTRACT)
    project.runpytest("-p", "no:launchwright", "-p", "no:cacheprovider").assert_outcomes(passed=1)


def test_keeps_a_conftest_override_of_the_session_fixtures(project: pytest.Pytester) -> None:
    project.makeconftest(OVERRIDE)
    project.makepyfile(test_inner=KEEPS_THE_OVERRIDE)
    project.runpytest("-p", "no:launchwright", "-p", "no:cacheprovider").assert_outcomes(passed=1)

import sys
import types

import pytest
import sqlalchemy as sa
from launchwright.db import (
    DbSessionSettings,
    DbSettings,
    create_sync_engine,
    import_session_class,
    sync_sessionmaker,
)
from launchwright.db.services.engine import session_options
from launchwright.kernel import LaunchwrightError
from sqlalchemy import orm
from sqlalchemy.pool import NullPool, QueuePool

URL = "postgresql://lw:lw@127.0.0.1:1/lw_test"
DEFAULT_OPTIONS = "-c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000"


def test_builds_a_sync_psycopg_engine_from_the_settings() -> None:
    engine = create_sync_engine(DbSettings(url=URL, echo=True, pool_size=3))
    assert engine.url.drivername == "postgresql+psycopg"
    assert engine.dialect.is_async is False
    assert engine.echo is True
    assert isinstance(engine.pool, QueuePool)
    assert engine.pool.size() == 3


def test_lets_a_pool_class_option_replace_the_pool_size() -> None:
    engine = create_sync_engine(DbSettings(url=URL, pool_size=3), poolclass=NullPool)
    assert isinstance(engine.pool, NullPool)


class ProjectSession(orm.Session):
    """A project session class that a dotted path names."""


@pytest.fixture
def session_module(monkeypatch: pytest.MonkeyPatch) -> str:
    module = types.ModuleType("lwdb_test_sessions")
    module.ProjectSession = ProjectSession  # type: ignore[attr-defined]
    module.NotASession = object  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, module.__name__, module)
    return module.__name__


def test_imports_the_session_class_of_a_dotted_path(session_module: str) -> None:
    assert import_session_class(f"{session_module}.ProjectSession") is ProjectSession
    assert import_session_class(None) is orm.Session


@pytest.mark.parametrize("name", ["NotASession", "Missing"])
def test_refuses_a_path_that_names_no_session_class(session_module: str, name: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        import_session_class(f"{session_module}.{name}")
    assert caught.value.code == "db.python.sessionClass"
    assert caught.value.context["path"] == f"{session_module}.{name}"


def test_sync_sessionmaker_gives_sessions_of_the_class_that_keep_values() -> None:
    engine = create_sync_engine(DbSettings(url=URL), poolclass=NullPool)
    with sync_sessionmaker(engine, ProjectSession)() as s:
        assert isinstance(s, ProjectSession)
        assert s.expire_on_commit is False
        assert s.get_bind() is engine


class Refused(Exception):
    """Stops a connect after ``do_connect`` has seen its parameters."""


def connect_params(engine: sa.Engine) -> dict[str, object]:
    """The parameters that ``engine`` gives psycopg, read before any network call."""
    seen: dict[str, object] = {}

    @sa.event.listens_for(engine, "do_connect")
    def capture(_dialect: object, _rec: object, _args: object, params: dict[str, object]) -> None:
        seen.update(params)
        raise Refused

    with pytest.raises(Refused):
        engine.connect()
    return seen


def test_moves_the_url_options_into_one_options_string_with_the_session_settings() -> None:
    url = "postgresql://lw:lw@127.0.0.1:1/lw_test?options=-c%20work_mem%3D5MB&application_name=url"
    session = {"statementTimeoutMs": 4321, "applicationName": "lw-test"}
    settings = DbSettings.model_validate({"url": url, "schema": "run_a", "session": session})
    engine = create_sync_engine(
        settings, poolclass=NullPool, connect_args={"options": "-c lock_timeout=99"}
    )
    assert "options" not in engine.url.query
    params = connect_params(engine)
    assert (params["options"], params["application_name"]) == (
        "-c work_mem=5MB -c statement_timeout=4321 -c idle_in_transaction_session_timeout=60000"
        " -c lock_timeout=99 -c search_path=run_a",
        "lw-test",
    )
    assert session_options(settings.session) == [
        "-c statement_timeout=4321",
        "-c idle_in_transaction_session_timeout=60000",
    ]


def test_keeps_the_application_name_of_the_caller() -> None:
    settings = DbSettings.model_validate(
        {"url": "postgresql://lw:lw@127.0.0.1:1/lw_test", "session": {"applicationName": "lw"}}
    )
    engine = create_sync_engine(
        settings, poolclass=NullPool, connect_args={"application_name": "caller"}
    )
    params = connect_params(engine)
    assert (params["application_name"], params["options"]) == ("caller", DEFAULT_OPTIONS)


def test_keeps_the_url_untouched_without_session_settings_or_schema() -> None:
    url = "postgresql://lw:lw@127.0.0.1:1/lw_test?options=-c%20work_mem%3D5MB"
    session = DbSessionSettings(statement_timeout_ms=None, idle_in_transaction_timeout_ms=None)
    engine = create_sync_engine(DbSettings(url=url, session=session))
    assert engine.url.query["options"] == "-c work_mem=5MB"


def test_sends_the_timeout_defaults_of_the_ts_pool_with_no_db_settings() -> None:
    # The TS client uses the same numbers: PG_TIMEOUT_DEFAULTS of modules/db/ts/src/config.mts.
    engine = create_sync_engine(DbSettings(url=URL), poolclass=NullPool)
    params = connect_params(engine)
    assert (params["options"], params["connect_timeout"]) == (DEFAULT_OPTIONS, 5)


def test_rounds_the_connect_timeout_up_to_whole_seconds() -> None:
    settings = DbSettings.model_validate({"url": URL, "pool": {"connectTimeoutMs": 2500}})
    engine = create_sync_engine(settings, poolclass=NullPool)
    assert connect_params(engine)["connect_timeout"] == 3

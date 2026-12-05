"""The SQLAlchemy engines and sessions over psycopg 3: async, and sync for project code.

Both engines send the ``db.session`` settings of TS: the timeouts as ``-c`` options and
``application_name`` as a connection parameter.
"""

from __future__ import annotations

import importlib
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager, contextmanager
from typing import Any

import sqlalchemy as sa
from launchwright.db.settings import DbSessionSettings, DbSettings
from launchwright.kernel import LaunchwrightError
from sqlalchemy import orm
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, create_async_engine

Session = AsyncSession
"""The session type that jobs and services take."""

SyncSession = orm.Session
"""The session type of sync callers, such as runners."""


def async_url(url: str) -> str:
    """The SQLAlchemy URL for psycopg 3: ``postgresql://`` becomes ``postgresql+psycopg://``."""
    for prefix in ("postgresql+psycopg://", "postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix) :]
    raise LaunchwrightError(
        "db.url",
        "The database URL must start with postgresql:// or postgres://.",
        context={"key": "db.url"},
    )


def session_options(session: DbSessionSettings | None) -> list[str]:
    """The ``-c`` options of the timeouts of the session settings, in the order of the TS client.

    ``application_name`` is no ``-c`` option: the server applies the startup parameters of the
    URL after ``options``, so it goes as a connection parameter, as in the TS client.
    """
    if session is None:
        return []
    values = [
        ("statement_timeout", session.statement_timeout_ms),
        ("lock_timeout", session.lock_timeout_ms),
        ("idle_in_transaction_session_timeout", session.idle_in_transaction_timeout_ms),
    ]
    return [f"-c {name}={value}" for name, value in values if value is not None]


def _connect(
    url: str,
    schema: str,
    session: DbSessionSettings | None,
    options: dict[str, Any],
    connect_timeout_ms: int | None = None,
) -> tuple[sa.URL, dict[str, Any]]:
    """The URL and the engine options with one ``connect_args`` ``options`` string.

    psycopg lets ``connect_args`` replace the ``options`` of the URL, so the URL ones move into
    the string. The order is: the URL, the session settings, the ``connect_args`` of the caller,
    then ``search_path`` for a ``schema`` other than ``public``. A later ``-c`` wins. The
    ``application_name`` of ``session`` wins over the URL, and the one of the caller over both.
    ``connect_timeout_ms`` goes as ``connect_timeout`` in whole seconds, rounded up, unless the
    caller gives one.
    """
    target = sa.make_url(async_url(url))
    connect_args = dict(options.pop("connect_args", {}))
    if connect_timeout_ms is not None:
        connect_args.setdefault("connect_timeout", -(-connect_timeout_ms // 1000))
    if session is not None and session.application_name is not None:
        connect_args.setdefault("application_name", session.application_name)
    added = session_options(session)
    if connect_args.get("options"):
        added.append(str(connect_args["options"]))
    if schema != "public":
        added.append(f"-c search_path={schema}")
    if added:
        own = target.query.get("options")
        given = [own] if isinstance(own, str) else list(own or ())
        connect_args["options"] = " ".join([*given, *added])
        target = target.difference_update_query(["options"])
    if connect_args:
        options["connect_args"] = connect_args
    return target, options


def create_engine(
    url: str,
    schema: str = "public",
    session: DbSessionSettings | None = None,
    connect_timeout_ms: int | None = None,
    **options: Any,
) -> AsyncEngine:
    """An async engine for a Postgres URL. ``options`` go to ``create_async_engine``.

    A ``schema`` other than ``public`` becomes the only ``search_path`` of each connection.
    ``session`` gives the ``db.session`` settings of each connection, and ``connect_timeout_ms``
    the ``db.pool.connectTimeoutMs`` bound of each new connection.
    """
    target, merged = _connect(url, schema, session, options, connect_timeout_ms)
    return create_async_engine(target, **merged)


def create_sync_engine(settings: DbSettings, **options: Any) -> sa.Engine:
    """A sync engine with the URL, schema, session, connect bound, echo and pool size of settings.

    ``options`` go to ``sqlalchemy.create_engine`` and win over the settings. With a
    ``poolclass`` in ``options``, the pool size of the settings does not apply.
    """
    base: dict[str, Any] = {"echo": settings.echo}
    if "poolclass" not in options:
        base["pool_size"] = settings.pool_size
    target, merged = _connect(
        settings.url,
        settings.db_schema,
        settings.session,
        {**base, **options},
        settings.pool.connect_timeout_ms,
    )
    return sa.create_engine(target, **merged)


@asynccontextmanager
async def session(engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    """A session in one transaction. It commits when the block ends and rolls back on an error."""
    async with AsyncSession(engine, expire_on_commit=False) as s, s.begin():
        yield s


def import_session_class(path: str | None) -> type[orm.Session]:
    """The session class of the dotted path ``path``, such as ``app.db.GuardedSession``.

    ``None`` gives ``orm.Session``. A path that does not import, or a class that is not a
    subclass of ``orm.Session``, raises ``db.python.sessionClass``.
    """
    if path is None:
        return orm.Session
    module_name, _, name = path.rpartition(".")
    context = {"key": "db.python.sessionClass", "path": path}
    try:
        found = getattr(importlib.import_module(module_name), name) if module_name else None
    except (ImportError, AttributeError) as error:
        raise LaunchwrightError(
            "db.python.sessionClass", f"Cannot import the session class {path}.", context=context
        ) from error
    if not (isinstance(found, type) and issubclass(found, orm.Session)):
        raise LaunchwrightError(
            "db.python.sessionClass",
            f"{path} is not a subclass of sqlalchemy.orm.Session.",
            context=context,
        )
    return found


def sync_sessionmaker(
    engine: sa.Engine | sa.Connection, session_class: type[orm.Session] = orm.Session
) -> orm.sessionmaker[orm.Session]:
    """A sessionmaker of ``session_class`` on ``engine`` with ``expire_on_commit=False``."""
    return orm.sessionmaker(bind=engine, class_=session_class, expire_on_commit=False)


@contextmanager
def sync_session(
    engine: sa.Engine | sa.Connection,
    *,
    session_class: type[orm.Session] = orm.Session,
    factory: Callable[[], orm.Session] | None = None,
) -> Iterator[orm.Session]:
    """A sync session in one transaction, with the settings of ``session``.

    ``factory`` wins over ``session_class``, for example a ``sync_sessionmaker`` or the
    ``sync_db`` fixture. It commits when the block ends and rolls back on an error.
    """
    opened = factory() if factory is not None else session_class(engine, expire_on_commit=False)
    with opened as s, s.begin():
        yield s

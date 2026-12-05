"""The dishka provider of launchwright-db."""

from collections.abc import AsyncIterator, Iterator
from typing import Any, ClassVar

import sqlalchemy as sa
from dishka import Scope, provide
from launchwright.db.services.engine import (
    create_engine,
    create_sync_engine,
    import_session_class,
    sync_sessionmaker,
)
from launchwright.db.services.migrations import pending_migrations
from launchwright.db.settings import DbSettings
from launchwright.kernel import BootError, LaunchwrightError, Provider, Settings
from sqlalchemy import orm
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession


class DbProvider(Provider):
    """Provides the engines at APP scope and one ``AsyncSession`` per REQUEST scope.

    The APP scope holds the ``AsyncEngine``, the sync ``sa.Engine`` with the same settings, and
    an ``orm.sessionmaker`` of the class of ``db.python.sessionClass`` on the sync engine. The
    container disposes each engine when it closes, and closes each session with its scope.
    ``eager`` lists the types that a ``SyncContainer`` resolves at start, so a bad ``db``
    section or session class fails there. ``boot`` checks the pending migrations when
    ``db.python.checkMigrations`` is true.
    """

    name = "db"
    section = "db"
    settings_model = DbSettings
    scope = Scope.APP
    eager: ClassVar[tuple[Any, ...]] = (
        DbSettings,
        AsyncEngine,
        sa.Engine,
        orm.sessionmaker[orm.Session],
    )

    def boot(self, settings: Settings) -> None:
        db = settings.section("db", DbSettings)
        if not db.python.check_migrations:
            return
        if db.migrations is None:
            raise BootError(
                "db.python.checkMigrations",
                "db.python.checkMigrations needs db.migrations, the migration folder.",
                module="db",
                key="db.migrations",
            )
        try:
            pending = pending_migrations(
                db.url, db.migrations, schema=db.db_schema, table=db.migrations_table
            )
        except LaunchwrightError as error:
            raise BootError(
                error.code, error.message, module="db", key="db.migrations", context=error.context
            ) from error
        if pending:
            raise BootError(
                "db.migrations.pending",
                f"{len(pending)} migration(s) are pending ({', '.join(pending)}). Run"
                " `lw db migrate`.",
                module="db",
                key="db.migrations",
                context={"pending": pending},
            )

    @provide
    async def engine(self, settings: DbSettings) -> AsyncIterator[AsyncEngine]:
        engine = create_engine(
            settings.url,
            schema=settings.db_schema,
            session=settings.session,
            connect_timeout_ms=settings.pool.connect_timeout_ms,
            echo=settings.echo,
            pool_size=settings.pool_size,
        )
        yield engine
        await engine.dispose()

    @provide
    def sync_engine(self, settings: DbSettings) -> Iterator[sa.Engine]:
        engine = create_sync_engine(settings)
        yield engine
        engine.dispose()

    @provide
    def sync_sessions(
        self, engine: sa.Engine, settings: DbSettings
    ) -> orm.sessionmaker[orm.Session]:
        return sync_sessionmaker(engine, import_session_class(settings.python.session_class))

    @provide(scope=Scope.REQUEST)
    async def session(self, engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
        async with AsyncSession(engine, expire_on_commit=False) as s:
            yield s

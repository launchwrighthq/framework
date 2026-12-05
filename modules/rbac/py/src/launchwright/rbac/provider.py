"""The dishka provider of launchwright-rbac."""

from dishka import Scope, provide
from launchwright.kernel import Provider, Settings
from launchwright.rbac.services.reader import RbacReader, RbacTables
from launchwright.rbac.settings import RbacSettings
from sqlalchemy.ext.asyncio import AsyncSession


class RbacProvider(Provider):
    """Provides ``RbacTables`` at APP scope and one ``RbacReader`` per REQUEST scope.

    The reader uses the ``AsyncSession`` of ``DbProvider``. ``boot`` checks the ``rbac`` entry
    of the table map, so an unknown table key fails at boot.
    """

    name = "rbac"
    requires = ("db",)
    section = "db"
    settings_model = RbacSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        RbacTables.named(settings.section("db", RbacSettings).tables.get("rbac"))

    @provide
    def tables(self, settings: RbacSettings) -> RbacTables:
        return RbacTables.named(settings.tables.get("rbac"))

    @provide(scope=Scope.REQUEST)
    def reader(self, session: AsyncSession, tables: RbacTables) -> RbacReader:
        return RbacReader(session, tables)

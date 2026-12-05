"""The dishka provider of launchwright-audit."""

from typing import Any, ClassVar

from dishka import Scope, provide
from launchwright.audit.services.log import AuditLog
from launchwright.audit.settings import AuditSettings
from launchwright.kernel import Clock, Provider
from sqlalchemy.ext.asyncio import AsyncEngine


class AuditProvider(Provider):
    """Provides ``AuditLog`` at APP scope on the engine of ``DbProvider`` and the kernel clock.

    ``eager`` makes a ``SyncContainer`` build the settings and the log at start, so a bad
    ``audit`` section fails there.
    """

    name = "audit"
    requires = ("db",)
    section = "audit"
    settings_model = AuditSettings
    scope = Scope.APP
    eager: ClassVar[tuple[Any, ...]] = (AuditSettings, AuditLog)

    @provide
    def audit_log(self, engine: AsyncEngine, settings: AuditSettings, clock: Clock) -> AuditLog:
        return AuditLog(
            engine,
            settings.table,
            settings.redact,
            clock,
            allow=settings.allow,
            max_limit=settings.max_limit,
            export_max=settings.export_max,
        )

"""The dishka provider of launchwright-storage."""

from dishka import Scope, provide
from launchwright.kernel import Provider, Settings
from launchwright.storage.services.manager import StorageManager
from launchwright.storage.settings import StorageSettings


class StorageProvider(Provider):
    """Provides the ``StorageManager`` at APP scope. Boot builds every configured driver."""

    name = "storage"
    section = "storage"
    settings_model = StorageSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        StorageManager(settings.section("storage", StorageSettings)).check_drivers()

    @provide
    def manager(self, settings: StorageSettings) -> StorageManager:
        return StorageManager(settings)

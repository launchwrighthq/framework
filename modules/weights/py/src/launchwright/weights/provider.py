"""The dishka provider of launchwright-weights."""

from collections.abc import Iterator

from dishka import Scope, provide
from launchwright.kernel import BootError, LaunchwrightError, Provider, Settings
from launchwright.storage import StorageManager, StorageSettings
from launchwright.weights.services.lock import WeightsLock, load_lock
from launchwright.weights.services.store import Weights, build_weights
from launchwright.weights.settings import WeightsSettings


class WeightsProvider(Provider):
    """Provides ``Weights`` and the ``WeightsLock`` at APP scope. Needs ``StorageProvider``.

    Boot checks that the mirror driver exists in the ``storage`` section and, with
    ``mirror.presign``, that it can presign.
    """

    name = "weights"
    requires = ("storage",)
    section = "weights"
    settings_model = WeightsSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        mirror = settings.section("weights", WeightsSettings).mirror
        if mirror is None:
            return
        storage = StorageManager(settings.section("storage", StorageSettings))
        try:
            driver = storage.driver(mirror.driver)
        except BootError:
            raise
        except LaunchwrightError as error:
            raise BootError(
                "weights.mirror.driver",
                f"weights.mirror.driver names no storage driver: {error.message}",
                module="weights",
                key="weights.mirror.driver",
            ) from error
        if mirror.presign and not driver.supports("presign"):
            raise BootError(
                "weights.mirror.presign",
                f"storage driver '{driver.name}' cannot presign",
                module="weights",
                key="weights.mirror.presign",
            )

    @provide
    def weights(self, settings: WeightsSettings, storage: StorageManager) -> Iterator[Weights]:
        built = build_weights(settings, storage)
        yield built
        built.close()

    @provide
    def lock(self, settings: WeightsSettings) -> WeightsLock:
        return load_lock(settings.lock)

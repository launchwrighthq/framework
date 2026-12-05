"""The dishka provider of launchwright-gpu-image."""

from __future__ import annotations

from dishka import Scope, provide
from launchwright.gpu_image.drivers.docker.contract import DockerClient
from launchwright.gpu_image.services.docker import DockerManager
from launchwright.gpu_image.services.images import GpuImages
from launchwright.gpu_image.settings import GpuImageSettings
from launchwright.kernel import BootError, LaunchwrightError, Provider, Settings, Stamp
from launchwright.storage import StorageManager, StorageSettings

SECTION = "gpu-image"


def docker_manager(settings: GpuImageSettings) -> DockerManager:
    return DockerManager(settings.docker.model_dump())


class GpuImageProvider(Provider):
    """Provides ``GpuImages``, the ``DockerManager`` and the default ``DockerClient`` at APP
    scope. Needs ``StorageProvider`` for overlays. ``GpuImages`` takes the release id of the
    kernel ``Stamp``.

    Boot builds every configured docker driver and checks that the overlay driver exists in the
    ``storage`` section. Boot does not read the recipes: a GPU host has none.
    """

    name = SECTION
    requires = ("storage",)
    section = SECTION
    settings_model = GpuImageSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        parsed = settings.section(SECTION, GpuImageSettings)
        try:
            docker_manager(parsed).check_drivers()
        except BootError as error:
            key = f"{SECTION}.{error.key}" if error.key else f"{SECTION}.docker"
            raise BootError(
                error.code, error.reason, module=SECTION, key=key, context=error.context
            ) from error
        except LaunchwrightError as error:
            raise BootError(
                error.code, error.message, module=SECTION, key=f"{SECTION}.docker"
            ) from error
        storage = StorageManager(settings.section("storage", StorageSettings))
        try:
            storage.driver(parsed.overlay.driver)
        except BootError:
            raise
        except LaunchwrightError as error:
            raise BootError(
                "gpu-image.overlay.driver",
                f"gpu-image.overlay.driver names no storage driver: {error.message}",
                module=SECTION,
                key=f"{SECTION}.overlay.driver",
            ) from error

    @provide
    def manager(self, settings: GpuImageSettings) -> DockerManager:
        return docker_manager(settings)

    @provide
    def docker(self, manager: DockerManager) -> DockerClient:
        return manager.driver()

    @provide
    def images(
        self,
        settings: GpuImageSettings,
        docker: DockerClient,
        storage: StorageManager,
        stamp: Stamp,
    ) -> GpuImages:
        return GpuImages(settings, docker, storage, release=stamp.release)

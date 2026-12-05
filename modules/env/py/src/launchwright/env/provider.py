"""The dishka provider of launchwright-env."""

from dishka import Scope, provide
from launchwright.env.services.registry import EnvRegistry, EnvRegistryError, load_env_registry
from launchwright.env.settings import EnvSettings
from launchwright.kernel import BootError, Provider


class EnvProvider(Provider):
    """Provides the merged ``EnvRegistry`` at APP scope."""

    name = "env"
    section = "env"
    settings_model = EnvSettings
    scope = Scope.APP

    @provide
    def registry(self, settings: EnvSettings) -> EnvRegistry:
        try:
            return load_env_registry(settings.files)
        except EnvRegistryError as error:
            raise BootError(
                "env.registry", f"env registry is invalid: {error}", module="env"
            ) from error

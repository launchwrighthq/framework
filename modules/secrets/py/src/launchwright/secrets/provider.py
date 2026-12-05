"""The dishka provider of launchwright-secrets."""

from collections.abc import AsyncIterator, Mapping

from dishka import Scope, provide
from launchwright.kernel import BootContext, BootError, Clock, LaunchwrightError, Provider, Settings
from launchwright.kernel.key_words import set_redact_lists
from launchwright.secrets.services.manager import SecretsManager
from launchwright.secrets.services.sealed_box import SealedBox
from launchwright.secrets.services.sealed_keys import holds_sealing_key, keys_from_env
from launchwright.secrets.settings import SecretsSettings


def build_sealed_box(
    settings: SecretsSettings, environ: Mapping[str, str] | None = None
) -> SealedBox:
    """Build the sealed box from settings. A missing or bad key raises ``BootError`` naming it.

    ``keys`` names env keys. Their values come from ``environ``, the env slice of
    the app. Without ``environ``, the slice is empty, so each env key of ``keys`` is unset.
    """
    if settings.sealed is None:
        raise BootError(
            "secrets.sealed.unconfigured",
            "settings secrets.sealed is not set, so there is no sealed box",
            module="secrets",
            key="secrets.sealed.key",
        )
    sealed = settings.sealed
    try:
        keys = keys_from_env(sealed.keys, {} if environ is None else environ)
        return SealedBox(
            sealed.key,
            sealed.index_key,
            keys=keys,
            current=sealed.current,
            derive_key=sealed.derive_key,
        )
    except LaunchwrightError as error:
        key = error.context.get("key", "key")
        raise BootError(
            "secrets.sealed.key",
            f"secrets.sealed.{key} is invalid: {error.message}",
            module="secrets",
            key=f"secrets.sealed.{key}",
        ) from error


class SecretsProvider(Provider):
    """Provides the ``SealedBox`` and the store ``SecretsManager`` at APP scope.

    The manager builds a store driver at its first use, so a process that reads no secret boots
    without the store config. The container closes the manager and its drivers.

    With ``sealed`` set and a sealing key in the process (``holds_sealing_key``), boot builds the
    box. A process with no sealing key boots, and its first ``SealedBox`` raises
    ``secrets.sealed.key``.

    Register gives ``secrets.redact`` to the kernel (``set_redact_lists``), so the kernel logger,
    observe and audit redact with the same lists. A line logged before it uses the earlier lists.

    ``env`` is the loaded env slice of the process (``load_settings(...).values``). The env keys
    of ``sealed.keys`` come from it only, so a key outside the slice is absent. Without ``env``,
    the slice is empty.
    """

    name = "secrets"
    section = "secrets"
    settings_model = SecretsSettings
    scope = Scope.APP

    def __init__(self, env: Mapping[str, str] | None = None) -> None:
        super().__init__()
        self._env = env

    def register(self, app: BootContext) -> None:
        redact = app.settings.section("secrets", SecretsSettings).redact
        set_redact_lists(redact.words, redact.allow)

    def boot(self, settings: Settings) -> None:
        section = settings.section("secrets", SecretsSettings)
        sealed = section.sealed
        environ = {} if self._env is None else self._env
        if sealed is not None and holds_sealing_key(sealed.key, sealed.keys, environ):
            build_sealed_box(section, self._env)

    @provide
    def sealed_box(self, settings: SecretsSettings) -> SealedBox:
        return build_sealed_box(settings, self._env)

    @provide
    async def store(self, settings: SecretsSettings, clock: Clock) -> AsyncIterator[SecretsManager]:
        manager = SecretsManager(settings, clock)
        yield manager
        await manager.close()

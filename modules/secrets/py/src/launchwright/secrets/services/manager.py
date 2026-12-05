"""The store manager: the secret store drivers by name, read side."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, ClassVar

from launchwright.kernel import Clock, DriverFactory, Manager, SystemClock
from launchwright.secrets.drivers.store.aws_secrets_manager import AwsSecretsManagerDriver
from launchwright.secrets.drivers.store.aws_ssm import AwsSsmDriver
from launchwright.secrets.drivers.store.contract import SecretsDriver
from launchwright.secrets.drivers.store.fake import FakeSecretsDriver
from launchwright.secrets.drivers.store.file import FileSecretsDriver
from launchwright.secrets.drivers.store.infisical import InfisicalSecretsDriver
from launchwright.secrets.drivers.store.instance import InstanceSecretsDriver
from launchwright.secrets.settings import SecretsSettings


class SecretsManager(Manager[SecretsDriver]):
    """``driver()`` gives the store of ``secrets.default``. A project adds a driver with
    ``extend()``. The ``github`` driver is a CI write target of the TS side, so a config that
    names it here raises ``kernel.driver.unknown``."""

    kind: ClassVar[str] = "secrets"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "file": lambda cfg: FileSecretsDriver(cfg),
        "aws-secrets-manager": lambda cfg: AwsSecretsManagerDriver(cfg),
        "aws-ssm": lambda cfg: AwsSsmDriver(cfg),
        "fake": lambda cfg: FakeSecretsDriver(cfg),
    }

    def __init__(
        self, config: SecretsSettings | Mapping[str, Any], clock: Clock | None = None
    ) -> None:
        settings = (
            config
            if isinstance(config, SecretsSettings)
            else SecretsSettings.model_validate(config)
        )
        super().__init__(settings)
        clock = clock or SystemClock()
        self.extend("instance", lambda cfg: InstanceSecretsDriver(cfg, clock=clock))
        self.extend("infisical", lambda cfg: InfisicalSecretsDriver(cfg, clock=clock))

    async def get(self, key: str) -> str | None:
        """The value of ``key`` in the default store, or None."""
        return await self.driver().get(key)

    async def close(self) -> None:
        """Close every driver that this manager built."""
        for driver in self._cache.values():
            await driver.close()
        self._cache.clear()

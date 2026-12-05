"""The ``fake`` store driver for tests."""

from collections.abc import Mapping
from typing import Any

from launchwright.kernel import BaseDriver
from launchwright.secrets.drivers.store.contract import LIST, STORE_SPEC_VERSION


class FakeSecretsDriver(BaseDriver):
    """An in-memory store with the start values of ``values``. It supports ``list``."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", STORE_SPEC_VERSION, [LIST])
        self.values: dict[str, str] = {
            str(k): str(v) for k, v in dict((cfg or {}).get("values", {})).items()
        }

    async def get(self, key: str) -> str | None:
        return self.values.get(key)

    async def list(self, prefix: str) -> list[str]:
        return sorted(k for k in self.values if k.startswith(prefix))

    async def close(self) -> None:
        return None

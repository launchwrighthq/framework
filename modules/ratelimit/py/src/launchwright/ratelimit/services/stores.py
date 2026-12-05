"""The rate stores (driver kind ``store``): memory, fake, redis and database."""

from typing import Any, ClassVar

from launchwright.kernel import DriverFactory, LaunchwrightError, Manager
from launchwright.ratelimit.drivers.store.contract import RateStoreDriver
from launchwright.ratelimit.drivers.store.database import DatabaseRateStoreDriver
from launchwright.ratelimit.drivers.store.fake import FakeRateStoreDriver
from launchwright.ratelimit.drivers.store.memory import MemoryRateStoreDriver
from launchwright.ratelimit.drivers.store.redis import RedisRateStoreDriver


class RateStoreManager(Manager[RateStoreDriver]):
    """``ratelimit.store`` names the default store; a policy can name another."""

    kind: ClassVar[str] = "ratelimit"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "memory": lambda cfg: MemoryRateStoreDriver(),
        "fake": lambda cfg: FakeRateStoreDriver(),
        "redis": lambda cfg: RedisRateStoreDriver(cfg),
        "database": lambda cfg: DatabaseRateStoreDriver(cfg),
    }

    async def close(self) -> None:
        """Close every store that this manager built."""
        errors: list[Exception] = []
        for store in self._cache.values():
            try:
                await store.close()
            except Exception as error:  # noqa: BLE001 - collected and raised below
                errors.append(error)
        self._cache.clear()
        if errors:
            raise LaunchwrightError("ratelimit.close", "cannot close the rate stores") from (
                errors[0] if len(errors) == 1 else ExceptionGroup("close", errors)
            )

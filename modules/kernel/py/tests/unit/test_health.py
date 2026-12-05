from launchwright.kernel import (
    BootContext,
    HealthRegistry,
    HealthResult,
    Provider,
    make_container,
)


async def passing() -> HealthResult:
    return HealthResult(ok=True)


async def broken() -> HealthResult:
    raise ConnectionError("db down")


async def test_runs_every_check_and_reports_a_raising_check_as_failed() -> None:
    registry = HealthRegistry()
    registry.register("cache", passing)
    registry.register("db", broken)
    assert await registry.run() == {
        "cache": HealthResult(ok=True),
        "db": HealthResult(ok=False, detail="db down"),
    }


class CheckProvider(Provider):
    name = "checks"

    def register(self, app: BootContext) -> None:
        app.health.register("cache", passing)


async def test_provides_the_registry_that_providers_register_checks_on() -> None:
    container = make_container([CheckProvider()], {}, announce=False)
    registry = await container.get(HealthRegistry)
    assert registry is (await container.get(BootContext)).health
    assert await registry.run() == {"cache": HealthResult(ok=True)}
    await container.close()

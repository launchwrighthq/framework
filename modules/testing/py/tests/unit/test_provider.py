from launchwright.kernel import make_container
from launchwright.testing import TestingProvider, TestingSettings


async def test_provides_the_testing_settings_section() -> None:
    container = make_container([TestingProvider()], {"testing": {"seed": 7, "workers": 2}})
    settings = await container.get(TestingSettings)
    assert (settings.seed, settings.workers) == (7, 2)
    await container.close()

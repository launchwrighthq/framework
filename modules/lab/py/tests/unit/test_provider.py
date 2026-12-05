import pytest
from launchwright.kernel import BootError, make_container
from launchwright.lab import LabProvider, LabSettings


async def test_provides_the_lab_settings_with_their_defaults() -> None:
    container = make_container([LabProvider()], {"lab": {"maxFileBytes": 1000}})
    settings = await container.get(LabSettings)
    assert settings.max_file_bytes == 1000
    assert settings.client == "apps/client/vite.config.ts"
    assert settings.judge_profile is None
    await container.close()


def test_fails_boot_on_a_bad_key_and_names_it() -> None:
    with pytest.raises(BootError) as info:
        make_container([LabProvider()], {"lab": {"maxFileBytes": -1}})
    assert "lab.maxFileBytes" in info.value.message

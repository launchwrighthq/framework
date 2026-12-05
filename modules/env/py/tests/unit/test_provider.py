from pathlib import Path

import pytest
from launchwright.env import EnvProvider, EnvRegistry
from launchwright.kernel import BootError, make_container


async def test_provider_binds_registry(tmp_path: Path) -> None:
    file = tmp_path / "env.toml"
    file.write_text(
        '[keys.APP_URL]\ntype = "url"\nsecret = false\nblock = "App"\nsummary = "Public URL"\n'
    )
    container = make_container([EnvProvider()], {"env": {"files": [str(file)]}})
    registry = await container.get(EnvRegistry)
    assert [k.name for k in registry.keys] == ["APP_URL"]
    await container.close()


async def test_provider_fails_on_invalid_file(tmp_path: Path) -> None:
    file = tmp_path / "env.toml"
    file.write_text('[keys.BAD]\ntype = "nope"\n')
    container = make_container([EnvProvider()], {"env": {"files": [str(file)]}})
    with pytest.raises(BootError):
        await container.get(EnvRegistry)
    await container.close()

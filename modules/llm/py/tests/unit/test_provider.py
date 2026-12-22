"""The provider: a product driver goes through ``extend`` before the boot check."""

import json
import shutil
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from dishka import AsyncContainer
from launchwright.kernel import BootError, Settings, make_container
from launchwright.llm import (
    ChatRequest,
    DriverFactories,
    FakeChatDriver,
    LlmManager,
    LlmProvider,
    PostgresLedger,
    PostgresPrices,
    UserMessage,
    build_ledger,
    build_manager,
)

SETTINGS: dict[str, Any] = {
    "llm": {
        "profiles": {"cli": {"driver": "custom-cli", "defaultModel": "sonnet"}},
        "tasks": {"classify": "cli"},
        "ledger": {"enabled": False},
    }
}


class ProductDriver(FakeChatDriver):
    """A chat driver that the framework does not ship, as a product adds one."""


@pytest.fixture
def product() -> ProductDriver:
    return ProductDriver("custom-cli")


@pytest.fixture
async def container(product: ProductDriver) -> AsyncIterator[AsyncContainer]:
    drivers = {"custom-cli": DriverFactories(chat=lambda p: product)}
    built = make_container([LlmProvider(drivers=drivers)], SETTINGS, announce=False)
    yield built
    await built.close()


async def test_boots_and_answers_through_a_product_driver(
    container: AsyncContainer, product: ProductDriver
) -> None:
    product.push({"text": "button"})
    manager = await container.get(LlmManager)
    result = await manager.chat("classify", ChatRequest(messages=[UserMessage("What is it?")]))
    assert (result.text, result.route.driver) == ("button", "custom-cli")
    assert [c.model for c in product.calls] == ["sonnet"]


def test_fails_boot_on_a_profile_whose_driver_no_one_added() -> None:
    with pytest.raises(BootError) as caught:
        make_container([LlmProvider()], SETTINGS, announce=False)
    assert caught.value.key == "llm.profiles.cli.driver"


def test_build_ledger_gives_the_ledger_and_prices_of_the_table_map() -> None:
    db = {"url": "postgresql://db.test/app", "tables": {"llm": {"calls": "x_calls"}}}
    parts = build_ledger(Settings({"db": db, "llm": {}}))
    assert parts is not None
    ledger, prices = parts
    assert isinstance(ledger, PostgresLedger)
    assert isinstance(prices, PostgresPrices)
    assert (ledger.table, prices.table) == ("x_calls", "llm_prices")


def test_build_ledger_is_off_without_a_url_or_with_the_switch_off() -> None:
    assert build_ledger(Settings({"llm": {}})) is None
    off = {"db": {"url": "postgresql://db.test/app"}, "llm": {"ledger": {"enabled": False}}}
    assert build_ledger(Settings(off)) is None


PROMPTS = Path(__file__).parents[3] / "fixtures" / "prompts"
DEMO = ["demo/answer", "demo/greet", "demo/remember"]


def copy_calls(folder: Path, name: str) -> Path:
    shutil.copytree(PROMPTS / "demo", folder / name)
    return folder


def write_apps(root: Path) -> None:
    apps = {"apps": {"bot": {"runtime": "python", "path": "apps/bot", "modules": ["llm"]}}}
    (root / "contracts").mkdir()
    (root / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")


def call_names(prompts: dict[str, Any], app: str | None = None) -> list[str]:
    settings = Settings({"llm": {"ledger": {"enabled": False}, "prompts": prompts}})
    library = build_manager(settings, app=app).prompts
    assert library is not None
    return library.names()


def test_reads_a_relative_prompt_folder_from_the_root_that_holds_the_app_contract(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    write_apps(tmp_path)
    copy_calls(tmp_path / "prompts", "demo")
    cwd = tmp_path / "apps" / "bot"
    cwd.mkdir(parents=True)
    monkeypatch.chdir(cwd)
    assert call_names({"dir": "prompts"}) == DEMO


def test_reads_the_folder_of_the_own_app_and_the_shared_folder_in_another(tmp_path: Path) -> None:
    shared = copy_calls(tmp_path / "shared", "demo")
    own = copy_calls(tmp_path / "own", "bot")
    prompts = {"dir": str(shared), "dirs": {"bot": str(own)}}
    assert call_names(prompts, "bot") == ["bot/answer", "bot/greet", "bot/remember"]
    assert call_names(prompts, "ai") == DEMO
    assert call_names(prompts) == DEMO


def test_names_the_dirs_entry_of_the_app_that_the_container_runs_for_a_missing_folder(
    tmp_path: Path,
) -> None:
    write_apps(tmp_path)
    llm = {"ledger": {"enabled": False}, "prompts": {"dirs": {"bot": str(tmp_path / "none")}}}
    with pytest.raises(BootError) as missing:
        make_container([LlmProvider()], {"llm": llm}, app="bot", root=tmp_path)
    assert missing.value.key == "llm.prompts.dirs.bot"

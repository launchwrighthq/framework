"""The provider: a product driver goes through ``extend`` before the boot check."""

from collections.abc import AsyncIterator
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

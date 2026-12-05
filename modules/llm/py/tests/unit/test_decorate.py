"""A consumer wraps the framework ``LlmManager`` with the dishka ``decorate``, with no subclass."""

from collections.abc import AsyncIterator
from typing import Any, cast

import pytest
from dishka import AsyncContainer, Scope, decorate
from launchwright.kernel import Provider, make_container
from launchwright.llm import (
    ChatRequest,
    DriverFactories,
    FakeChatDriver,
    LlmManager,
    LlmProvider,
    UserMessage,
)

SETTINGS: dict[str, Any] = {
    "llm": {
        "profiles": {"cli": {"driver": "claude-cli", "defaultModel": "sonnet"}},
        "tasks": {"ui_classify": "cli"},
        "ledger": {"enabled": False},
    }
}


class CountingLlm:
    """Counts the ``chat`` calls and passes every other member to the manager."""

    def __init__(self, inner: LlmManager) -> None:
        self.inner = inner
        self.tasks: list[str] = []

    async def chat(self, task: str, *args: Any, **kwargs: Any) -> Any:
        self.tasks.append(task)
        return await self.inner.chat(task, *args, **kwargs)

    def __getattr__(self, name: str) -> Any:
        return getattr(self.inner, name)


class CountingProvider(Provider):
    name = "app"
    requires = ("llm",)
    scope = Scope.APP

    @decorate
    def count(self, inner: LlmManager) -> LlmManager:
        return cast(LlmManager, CountingLlm(inner))


@pytest.fixture
def driver() -> FakeChatDriver:
    return FakeChatDriver("claude-cli")


@pytest.fixture
async def container(driver: FakeChatDriver) -> AsyncIterator[AsyncContainer]:
    drivers = {"claude-cli": DriverFactories(chat=lambda p: driver)}
    providers = [LlmProvider(drivers=drivers), CountingProvider()]
    built = make_container(providers, SETTINGS, announce=False)
    yield built
    await built.close()


async def test_counts_the_chat_calls_of_the_framework_manager(
    container: AsyncContainer, driver: FakeChatDriver
) -> None:
    driver.push({"text": "button"})
    manager = await container.get(LlmManager)
    result = await manager.chat("ui_classify", ChatRequest(messages=[UserMessage("What is it?")]))
    assert result.text == "button"
    assert isinstance(manager, CountingLlm)
    assert manager.tasks == ["ui_classify"]

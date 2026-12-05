"""A consumer replaces each decision of the llm service with a dishka provider, with no subclass."""

from collections.abc import AsyncIterator, Sequence
from typing import Any, cast

import pytest
from dishka import AsyncContainer, Scope, decorate, provide
from launchwright.kernel import Provider, make_container
from launchwright.llm import (
    AnswerCheck,
    AnswerCheckInput,
    ChainWalk,
    ChainWalkInput,
    ChatRequest,
    FailoverAction,
    FailoverInput,
    FailoverPolicy,
    FakeChatDriver,
    LlmError,
    LlmManager,
    LlmProvider,
    RouteLink,
    UserMessage,
    default_answer_check,
    default_chain_walk,
    default_failover,
)

SETTINGS: dict[str, Any] = {
    "llm": {
        "profiles": {
            "primary": {"driver": "fake", "defaultModel": "fake-small"},
            "backup": {"driver": "fake", "defaultModel": "fake-large"},
        },
        "tasks": {"summarize": "primary|backup"},
        "ledger": {"enabled": False},
    }
}
ASK = ChatRequest(messages=[UserMessage("Hello.")])


def stop_at_blank(inp: FailoverInput) -> FailoverAction:
    return ("stop", 0) if inp.err.kind == "blank" else default_failover(inp)


def last_link_first(inp: ChainWalkInput) -> list[RouteLink]:
    return list(reversed(inp.links))


class FailoverStops(Provider):
    name = "app"
    requires = ("llm",)
    scope = Scope.APP

    @provide
    def failover(self) -> FailoverPolicy:
        return stop_at_blank


class BlankPasses(Provider):
    name = "app"
    requires = ("llm",)
    scope = Scope.APP

    @decorate
    def answer_check(self, inner: AnswerCheck) -> AnswerCheck:
        def check(inp: AnswerCheckInput) -> Any:
            return None if inp.result.text == "" else inner(inp)

        return check


class LastLinkFirst(Provider):
    name = "app"
    requires = ("llm",)
    scope = Scope.APP

    @provide
    def chain_walk(self) -> ChainWalk:
        return last_link_first


async def built(*extra: Provider) -> AsyncContainer:
    return make_container([LlmProvider(), *extra], SETTINGS, announce=False)


@pytest.fixture
async def closing() -> AsyncIterator[list[AsyncContainer]]:
    opened: list[AsyncContainer] = []
    yield opened
    for c in opened:
        await c.close()


async def manager_of(closing: list[AsyncContainer], *extra: Provider) -> LlmManager:
    container = await built(*extra)
    closing.append(container)
    return await container.get(LlmManager)


def blank_primary(manager: LlmManager) -> None:
    cast(FakeChatDriver, manager.chat_driver("primary")).push({"text": ""})


async def test_provides_the_default_policies(closing: list[AsyncContainer]) -> None:
    container = await built()
    closing.append(container)
    assert await container.get(FailoverPolicy) is default_failover
    assert await container.get(AnswerCheck) is default_answer_check
    assert await container.get(ChainWalk) is default_chain_walk
    manager = await container.get(LlmManager)
    blank_primary(manager)
    result = await manager.chat("summarize", ASK)
    assert (result.route.profile, result.route.position) == ("backup", 1)


async def test_takes_a_failover_policy_that_stops_at_a_blank_answer(
    closing: list[AsyncContainer],
) -> None:
    manager = await manager_of(closing, FailoverStops())
    blank_primary(manager)
    with pytest.raises(LlmError) as raised:
        await manager.chat("summarize", ASK)
    assert raised.value.code == "llm.blank"


async def test_takes_an_answer_check_that_lets_a_blank_answer_pass(
    closing: list[AsyncContainer],
) -> None:
    manager = await manager_of(closing, BlankPasses())
    blank_primary(manager)
    result = await manager.chat("summarize", ASK)
    assert result.text == ""
    assert result.route.profile == "primary"


async def test_takes_a_chain_walk_that_tries_the_last_link_first(
    closing: list[AsyncContainer],
) -> None:
    manager = await manager_of(closing, LastLinkFirst())
    result = await manager.chat("summarize", ASK)
    assert (result.route.profile, result.route.position) == ("backup", 0)


def test_the_default_chain_walk_keeps_the_chain_order() -> None:
    links: Sequence[RouteLink] = (RouteLink("a"), RouteLink("b"))
    assert default_chain_walk(ChainWalkInput("t", "task", links)) == list(links)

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
    ChatCall,
    ChatRequest,
    ChatResult,
    FailoverAction,
    FailoverInput,
    FailoverPolicy,
    FakeChatDriver,
    LlmError,
    LlmManager,
    LlmProvider,
    RouteLink,
    ToolCall,
    Usage,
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


def _checked(text: str, calls: list[ToolCall], tool_choice: Any) -> Any:
    call = ChatCall(model="m", messages=[UserMessage("Weather?")], tool_choice=tool_choice)
    result = ChatResult(text, calls, "end", Usage(1, 1), "m")
    return default_answer_check(AnswerCheckInput(result, call, "fake", "p", "m"))


def test_rejects_a_text_answer_to_a_required_tool_call() -> None:
    with pytest.raises(LlmError) as raised:
        _checked("It is sunny.", [], "required")
    assert raised.value.kind == "rejected"
    assert raised.value.message == "The request requires a tool call, and the answer has none."


def test_passes_a_tool_call_answer_to_a_required_tool_call() -> None:
    assert _checked("", [ToolCall("t1", "get_weather", {})], "required") is None


def test_keeps_a_blank_answer_to_a_required_tool_call_blank() -> None:
    with pytest.raises(LlmError) as raised:
        _checked("", [], "required")
    assert raised.value.kind == "blank"


@pytest.mark.parametrize("choice", ["auto", "none", None])
def test_passes_a_text_answer_to_a_request_that_requires_no_tool_call(choice: Any) -> None:
    assert _checked("It is sunny.", [], choice) is None

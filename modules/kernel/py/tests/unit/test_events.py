from typing import Any

import pytest
from launchwright.kernel import EventBus, EventDef, LaunchwrightError, define_event

USER_CREATED: EventDef[dict[str, int]] = define_event("user.created")
OTHER: EventDef[str] = define_event("other")


def test_define_event_keeps_name() -> None:
    assert USER_CREATED.name == "user.created"


async def test_emit_calls_sync_and_async_handlers_in_order() -> None:
    bus = EventBus()
    seen: list[str] = []

    def first(payload: dict[str, int]) -> None:
        seen.append(f"sync:{payload['id']}")

    async def second(payload: dict[str, int]) -> None:
        seen.append(f"async:{payload['id']}")

    bus.on(USER_CREATED, first)
    bus.on(USER_CREATED, second)
    await bus.emit(USER_CREATED, {"id": 1})
    assert seen == ["sync:1", "async:1"]


async def test_emit_only_reaches_handlers_of_that_event() -> None:
    bus = EventBus()
    seen: list[str] = []
    bus.on(OTHER, seen.append)
    await bus.emit(USER_CREATED, {"id": 1})
    assert seen == []


async def test_unsubscribe_stops_delivery() -> None:
    bus = EventBus()
    seen: list[str] = []
    off = bus.on(OTHER, seen.append)
    await bus.emit(OTHER, "a")
    off()
    off()
    await bus.emit(OTHER, "b")
    assert seen == ["a"]


async def test_emit_without_handlers_is_a_no_op() -> None:
    await EventBus().emit(OTHER, "nobody")


async def test_handler_failure_is_wrapped_with_cause() -> None:
    bus = EventBus()

    def broken(payload: str) -> None:
        raise RuntimeError("boom")

    bus.on(OTHER, broken)
    with pytest.raises(LaunchwrightError) as info:
        await bus.emit(OTHER, "x")
    assert info.value.code == "kernel.event.handler"
    assert info.value.context["event"] == "other"
    assert isinstance(info.value.__cause__, RuntimeError)


async def test_transport_receives_emit_and_dispatch_runs_handlers() -> None:
    bus = EventBus()
    sent: list[tuple[str, Any]] = []
    seen: list[str] = []

    async def transport(name: str, payload: Any) -> None:
        sent.append((name, payload))

    bus.on(OTHER, seen.append)
    bus.set_transport(transport)
    await bus.emit(OTHER, "queued")
    assert sent == [("other", "queued")]
    assert seen == []
    await bus.dispatch("other", "queued")
    assert seen == ["queued"]

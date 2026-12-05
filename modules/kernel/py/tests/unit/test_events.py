from collections.abc import Iterator
from typing import Any

import pytest
from launchwright.kernel import (
    Deliver,
    EventBus,
    EventDef,
    LaunchwrightError,
    add_commit_hook,
    define_event,
)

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


class FakeTx:
    """An executor whose commit and rollback a test drives. ``open`` False: no transaction."""

    def __init__(self, *, open: bool = True) -> None:
        self.open = open
        self.kept: list[Deliver] = []

    def commit(self) -> None:
        for deliver in self.kept:
            deliver(None)
        self.kept = []

    def rollback(self) -> None:
        self.kept = []


def fake_hook(conn: Any, deliver: Deliver) -> bool | None:
    if not isinstance(conn, FakeTx):
        return False
    if not conn.open:
        return None
    conn.kept.append(deliver)
    return True


@pytest.fixture
def hooked() -> Iterator[None]:
    off = add_commit_hook(fake_hook)
    yield
    off()


@pytest.mark.usefixtures("hooked")
async def test_emit_with_conn_runs_handlers_only_after_the_commit() -> None:
    bus = EventBus()
    seen: list[str] = []
    bus.on(OTHER, seen.append)
    tx = FakeTx()
    await bus.emit(OTHER, "kept", conn=tx)
    assert seen == []
    tx.commit()
    await bus.settled()
    assert seen == ["kept"]


@pytest.mark.usefixtures("hooked")
async def test_emit_with_conn_runs_no_handler_after_a_rollback() -> None:
    bus = EventBus()
    seen: list[str] = []
    bus.on(OTHER, seen.append)
    tx = FakeTx()
    await bus.emit(OTHER, "dropped", conn=tx)
    tx.rollback()
    tx.commit()
    await bus.settled()
    assert seen == []


@pytest.mark.usefixtures("hooked")
async def test_emit_with_conn_outside_a_transaction_runs_handlers_at_once() -> None:
    bus = EventBus()
    seen: list[str] = []
    bus.on(OTHER, seen.append)
    await bus.emit(OTHER, "now", conn=FakeTx(open=False))
    assert seen == ["now"]


@pytest.mark.usefixtures("hooked")
async def test_emit_skips_a_delivery_whose_commit_failed() -> None:
    bus = EventBus()
    seen: list[str] = []
    bus.on(OTHER, seen.append)
    tx = FakeTx()
    await bus.emit(OTHER, "lost", conn=tx)

    async def failed() -> bool:
        return False

    tx.kept[0](failed())
    await bus.settled()
    assert seen == []


async def test_emit_refuses_a_conn_that_no_commit_hook_takes() -> None:
    bus = EventBus()
    bus.on(OTHER, lambda _p: None)
    with pytest.raises(LaunchwrightError) as info:
        await bus.emit(OTHER, "x", conn=object())
    assert info.value.code == "kernel.event.executor"


async def test_transport_receives_the_conn_of_emit() -> None:
    bus = EventBus()
    sent: list[tuple[str, Any]] = []

    async def transport(name: str, payload: Any, *, conn: Any = None) -> None:
        sent.append((name, conn))

    bus.set_transport(transport)
    tx = FakeTx()
    await bus.emit(OTHER, "queued", conn=tx)
    assert sent == [("other", tx)]

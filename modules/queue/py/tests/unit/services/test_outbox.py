"""The listener names of the Python outbox."""

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import EventEnvelope, Outbox


async def _noop(e: EventEnvelope) -> None:
    return None


def test_refuses_a_second_listener_with_one_name_on_one_event() -> None:
    box = Outbox("postgresql://unused")
    box.on("shop.order_paid", _noop, listener="mail")
    with pytest.raises(LaunchwrightError) as info:
        box.on("shop.order_paid", _noop, listener="mail")
    assert info.value.code == "queue.outbox.listener"


def test_names_a_listener_after_its_event_and_position_by_default() -> None:
    box = Outbox("postgresql://unused")
    box.on("shop.order_paid", _noop)
    with pytest.raises(LaunchwrightError) as info:
        box.on("shop.order_paid", _noop, listener="shop.order_paid#1")
    assert info.value.context == {"event": "shop.order_paid", "listener": "shop.order_paid#1"}

"""The effect page: the argument checks, the in-memory page and the page of the fake store."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import Effect, EffectPage, FakeQueueDriver
from launchwright.queue.services.effect_page import check_page, page_effects
from launchwright.testing import FakeClock

START = datetime(2026, 3, 1, 12, 0, tzinfo=UTC)


def _effect(effect_id: str, name: str, state: str, created: datetime | None) -> Effect:
    fields = (effect_id, None, name, effect_id, state, "reconcile", {}, None, None, 0, 0, None)
    return Effect(*fields, None, created)


def test_pages_the_failed_effects_newest_first_with_their_total() -> None:
    failed = [_effect(f"f{m}", "a.send", "failed", START - timedelta(minutes=m)) for m in range(5)]
    rows = [*reversed(failed), _effect("c0", "a.send", "confirmed", START)]
    assert page_effects(rows, state="failed", limit=2, offset=2) == EffectPage(failed[2:4], 5)


def test_orders_equal_times_by_id_and_puts_a_row_with_no_time_last() -> None:
    rows = [
        _effect("e0", "a.send", "failed", None),
        _effect("e1", "a.send", "uncertain", START),
        _effect("e2", "a.send", "failed", START),
        _effect("e3", "b.send", "failed", START),
    ]
    found = page_effects(rows, name="a.send")
    assert ([e.id for e in found.rows], found.total) == (["e2", "e1", "e0"], 3)


@pytest.mark.parametrize(
    ("options", "argument"),
    [
        ({"state": "done"}, "state"),
        ({"name": ""}, "name"),
        ({"limit": 0}, "limit"),
        ({"limit": 501}, "limit"),
        ({"limit": True}, "limit"),
        ({"offset": -1}, "offset"),
    ],
)
def test_refuses_a_page_argument_out_of_its_range(options: dict[str, Any], argument: str) -> None:
    arguments: dict[str, Any] = {"state": None, "name": None, "limit": 50, "offset": 0}
    arguments.update(options)
    with pytest.raises(LaunchwrightError) as caught:
        check_page(**arguments)
    assert (caught.value.code, caught.value.context) == (
        "queue.effect.page",
        {"argument": argument, "value": options[argument]},
    )


async def test_pages_the_effects_of_the_fake_store(clock: FakeClock) -> None:
    driver = FakeQueueDriver(clock)
    for m in range(4):
        row = _effect(f"f{m}", "a.send", "failed", clock.now() - timedelta(minutes=m))
        driver.effects.rows[row.id] = row
    found = await driver.effects.page(state="failed", limit=2, offset=1)
    assert ([e.id for e in found.rows], found.total) == (["f1", "f2"], 4)

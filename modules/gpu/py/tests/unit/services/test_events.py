"""The limit events: one warning and one reached event per limit and UTC day."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from launchwright.gpu import MemoryFleetStore
from launchwright.gpu.budget import Limit, LimitSet, Usage, Use
from launchwright.gpu.services.events import LIMIT_REACHED, LIMIT_WARNING, emit_limits
from launchwright.kernel import EventBus

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)
LIMITS = LimitSet(groups={"video": Limit(daily={"USD": 100})})


def usage(spent: int) -> Usage:
    return Usage(groups={"video": Use({"USD": spent})}, name="production")


def bus(seen: list[tuple[str, Any]]) -> EventBus:
    events = EventBus()
    events.on(LIMIT_WARNING, lambda p: seen.append(("warning", p)))
    events.on(LIMIT_REACHED, lambda p: seen.append(("reached", p)))
    return events


async def test_emits_each_event_once_over_ten_passes_and_two_processes() -> None:
    seen: list[tuple[str, Any]] = []
    first = MemoryFleetStore(environment="production")
    stores = (first, MemoryFleetStore(environment="production", shared=first))
    events = bus(seen)
    for n in range(10):
        for store in stores:
            await emit_limits(
                events, store, LIMITS, usage(75 + 5 * n), NOW + timedelta(seconds=30 * n)
            )
    assert [(kind, p["spent"]) for kind, p in seen] == [("warning", 80), ("reached", 100)]
    assert seen[1][1] == {
        "environment": "production",
        "level": "group",
        "name": "video",
        "currency": "USD",
        "spent": 100,
        "limit": 100,
        "day": "2026-11-11",
    }


async def test_emits_again_on_the_next_utc_day() -> None:
    seen: list[tuple[str, Any]] = []
    store = MemoryFleetStore(environment="production")
    for days in (0, 1):
        await emit_limits(bus(seen), store, LIMITS, usage(80), NOW + timedelta(days=days))
    assert [p["day"] for _, p in seen] == ["2026-11-11", "2026-11-12"]


async def test_leaves_the_event_to_a_process_that_has_a_bus() -> None:
    seen: list[tuple[str, Any]] = []
    store = MemoryFleetStore(environment="production")
    await emit_limits(None, store, LIMITS, usage(80), NOW)
    await emit_limits(bus(seen), store, LIMITS, usage(80), NOW)
    assert [kind for kind, _ in seen] == ["warning"]

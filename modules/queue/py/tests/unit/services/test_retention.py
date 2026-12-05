"""Retention and the effect ledger on a queue driver of a project: the driver declares its optional
members, and ``run_retention`` and ``effect_store`` find them with no list of driver classes."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import cast

from launchwright.queue import (
    FakeQueueDriver,
    Outbox,
    Pruned,
    QueueDriver,
    RetentionSettings,
    run_retention,
)
from launchwright.queue.drivers.queue.fake import FakeEffectStore
from launchwright.queue.services.effect_store import effect_store
from launchwright.testing import FakeClock


class LedgerFixtureDriver:
    """A queue driver with no built-in class: ``prune``, ``prune_inbound`` and ``effects``."""

    def __init__(self) -> None:
        self.ledger = FakeQueueDriver().effects
        self.cuts: dict[str, datetime] = {}

    @property
    def effects(self) -> FakeEffectStore:
        return self.ledger

    async def prune(self, before: datetime, chunk: int | None = None) -> int:
        self.cuts["jobs"] = before
        return 3

    async def prune_inbound(self, before: datetime, chunk: int | None = None) -> int:
        self.cuts["inbound"] = before
        return 5


class BareFixtureDriver:
    """A queue driver with none of the optional members."""


class EmptyOutbox:
    """An outbox with no rows to prune."""

    async def prune(self, before: datetime, chunk: int | None = None) -> int:
        return 0


def as_driver(driver: object) -> QueueDriver:
    return cast(QueueDriver, driver)


async def test_prunes_jobs_and_inbound_ids_of_a_driver_that_declares_them(clock: FakeClock) -> None:
    driver = LedgerFixtureDriver()
    settings = RetentionSettings()
    pruned = await run_retention(as_driver(driver), cast(Outbox, EmptyOutbox()), settings, clock)
    assert pruned == Pruned(jobs=3, effects=0, events=0, inbound=5)
    now = clock.now()
    assert driver.cuts == {
        "jobs": now - timedelta(milliseconds=settings.jobs_ms),
        "inbound": now - timedelta(milliseconds=settings.inbound_ms),
    }


async def test_skips_each_step_that_the_driver_does_not_declare(clock: FakeClock) -> None:
    outbox = cast(Outbox, EmptyOutbox())
    pruned = await run_retention(as_driver(BareFixtureDriver()), outbox, RetentionSettings(), clock)
    assert pruned == Pruned(jobs=0, effects=0, events=0, inbound=0)


def test_finds_the_effect_ledger_that_the_driver_declares() -> None:
    driver = LedgerFixtureDriver()
    assert effect_store(as_driver(driver)) is driver.ledger
    assert effect_store(as_driver(BareFixtureDriver())) is None

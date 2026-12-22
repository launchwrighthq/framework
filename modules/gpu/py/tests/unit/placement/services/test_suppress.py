"""Rent suppression after repeated failed rents of a pool."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

import pytest
from launchwright.gpu import HostRecord
from launchwright.gpu.placement import (
    SLOW_START,
    PlacementRunner,
    Rent,
    ServiceLoad,
    StaticLoads,
    SuppressRules,
    rent_failed,
    suppressions,
)

from ....support.fleet import Clock, fleet, plan

RULES = SuppressRules(failures=3, window_seconds=3600, suppress_seconds=900)
REFUSED = "create failed: gpu.provider.refused"


def host(host_id: str, at: datetime, **changes: object) -> HostRecord:
    base = HostRecord(
        id=host_id,
        label=f"lw-speech-{host_id}",
        pool="speech",
        shape="a100",
        provider="fake",
        trust="trusted",
        price_minor=90,
        currency="USD",
        token_digest="d" * 64,
        services=("speech.transcribe",),
        created_at=at,
        state="dead",
        released_at=at,
    )
    return HostRecord(**{**base.__dict__, **changes})


def failed(host_id: str, at: datetime, reason: str = REFUSED) -> HostRecord:
    return host(host_id, at, release_reason=reason)


def test_a_failed_rent_is_a_host_that_ended_before_it_registered() -> None:
    at = Clock().now
    assert rent_failed(failed("a", at))
    assert rent_failed(failed("b", at, "provider dead"))
    assert rent_failed(failed("c", at, "watchdog: no broker beat"))
    assert not rent_failed(failed("d", at, "create failed: gpu.provider.capacity"))
    assert not rent_failed(failed("e", at, "create failed: gpu.provider.no_offer (uncertain)"))
    assert not rent_failed(failed("f", at, "fleet down"))
    assert not rent_failed(host("g", at, release_reason=REFUSED, registered_at=at))
    assert not rent_failed(host("h", at, state="starting", released_at=None))


def test_counts_a_slow_start_as_a_failed_rent() -> None:
    at = Clock().now
    assert rent_failed(failed("a", at, SLOW_START))
    assert rent_failed(host("b", at, release_reason=SLOW_START, registered_at=at))
    assert not rent_failed(host("c", at, state="running", released_at=None, registered_at=at))


def test_suppresses_the_pool_after_three_slow_starts_of_hosts_that_registered() -> None:
    now = Clock().now
    rows = [
        host(f"h{i}", now - timedelta(minutes=10 - i), release_reason=SLOW_START, registered_at=now)
        for i in range(RULES.failures)
    ]
    assert suppressions(rows, now, RULES)["speech"].failures == RULES.failures


def test_three_failures_in_a_row_suppress_the_pool_until_after_the_last_one() -> None:
    now = Clock().now
    rows = [failed(f"h{i}", now - timedelta(minutes=10 - i)) for i in range(3)]
    found = suppressions(rows, now, RULES)
    assert set(found) == {"speech"}
    assert found["speech"].failures == 3
    assert found["speech"].until == rows[-1].created_at + timedelta(seconds=900)
    later = rows[-1].created_at + timedelta(seconds=900)
    assert suppressions(rows, later, RULES) == {}


def test_a_registered_host_ends_the_run_and_neutral_ends_do_not_count() -> None:
    now = Clock().now
    rows = [
        failed("h0", now - timedelta(minutes=9)),
        failed("h1", now - timedelta(minutes=8)),
        host("ok", now - timedelta(minutes=7), registered_at=now, release_reason="idle"),
        failed("h2", now - timedelta(minutes=6)),
        failed("cap", now - timedelta(minutes=5), "create failed: gpu.provider.capacity"),
        failed("h3", now - timedelta(minutes=4)),
    ]
    assert suppressions(rows, now, RULES) == {}
    rows.append(failed("h4", now - timedelta(minutes=3)))
    assert suppressions(rows, now, RULES)["speech"].failures == 3


def test_failures_outside_the_window_or_with_the_rule_off_do_not_suppress() -> None:
    now = Clock().now
    old = [failed(f"h{i}", now - timedelta(hours=2, minutes=i)) for i in range(3)]
    assert suppressions(old, now, RULES) == {}
    recent = [failed(f"r{i}", now - timedelta(minutes=i)) for i in range(5)]
    assert suppressions(recent, now, SuppressRules(failures=0)) == {}


async def test_the_runner_gives_a_suppressed_rent_as_an_error_and_rents_nothing() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    for i in range(3):
        await f.store.add_host(failed(f"h{i}", clock() - timedelta(minutes=5 - i)))
    loads = StaticLoads({"speech.transcribe": ServiceLoad(2, 0, 60.0)})
    runner = PlacementRunner(f, loads, f.budget, clock, suppress=RULES)
    [applied] = await runner.run_once()
    assert applied.action == Rent("speech", 2, "demand")
    assert applied.error == "gpu.placement.rent_suppressed"
    assert applied.detail["failures"] == 3
    assert await f.store.hosts() == []
    clock.advance(minutes=15)
    [applied] = await runner.run_once()
    assert applied.ok
    assert len(await f.store.hosts()) == 2


async def test_the_runner_logs_a_suppression_once_and_again_for_a_later_one(
    caplog: pytest.LogCaptureFixture,
) -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    for i in range(3):
        await f.store.add_host(failed(f"h{i}", clock() - timedelta(minutes=5 - i)))
    loads = StaticLoads({"speech.transcribe": ServiceLoad(2, 0, 60.0)})
    runner = PlacementRunner(f, loads, f.budget, clock, suppress=RULES)

    def logged() -> int:
        return sum(1 for r in caplog.records if r.message == "placement action failed")

    with caplog.at_level(logging.WARNING, logger="launchwright.gpu.placement"):
        for _ in range(3):
            [applied] = await runner.run_once()
            assert applied.error == "gpu.placement.rent_suppressed"
        assert logged() == 1
        await f.store.add_host(failed("h9", clock()))
        [applied] = await runner.run_once()
        assert applied.error == "gpu.placement.rent_suppressed"
        assert logged() == 2


def test_counts_a_live_uncertain_create_as_a_failed_rent() -> None:
    at = Clock().now
    reason = f"{REFUSED} (uncertain)"
    assert rent_failed(host("a", at, state="requested", released_at=None, release_reason=reason))

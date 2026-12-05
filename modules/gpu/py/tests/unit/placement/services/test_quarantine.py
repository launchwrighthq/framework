"""The quarantine ladder of a machine and the strike that a host gives at its end."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from launchwright.gpu import HostRecord, StrikeRecord
from launchwright.gpu.placement import (
    SLOW_START,
    Quarantine,
    QuarantineRules,
    quarantined,
    strike_reason,
)
from launchwright.gpu.placement.services.suppress import NO_BEAT, PROVIDER_DEAD

NOW = datetime(2026, 11, 11, 8, 0, tzinfo=UTC)
RULES = QuarantineRules()
FIRST, SECOND, THIRD = RULES.steps
KEY = ("vast", "m-12")


def strike(strike_id: str, age_seconds: float, **changes: object) -> StrikeRecord:
    base = StrikeRecord(
        id=strike_id,
        provider="vast",
        machine="m-12",
        reason="no beat",
        at=NOW - timedelta(seconds=age_seconds),
        owner="o-7",
    )
    return StrikeRecord(**{**base.__dict__, **changes})


def ended(reason: str | None, **changes: object) -> HostRecord:
    base = HostRecord(
        id="h1",
        label="lw-speech-h1",
        pool="speech",
        shape="a100",
        provider="vast",
        trust="untrusted",
        price_minor=95,
        currency="USD",
        token_digest="d" * 64,
        services=("speech.transcribe",),
        created_at=NOW,
        state="released",
        released_at=NOW,
        release_reason=reason,
        provider_machine="m-12",
        provider_owner="o-7",
    )
    return HostRecord(**{**base.__dict__, **changes})


def test_gives_no_quarantine_to_a_machine_with_no_strike() -> None:
    assert quarantined([], NOW, RULES) == {}


def test_holds_a_machine_for_the_first_step_after_one_strike() -> None:
    found = quarantined([strike("h1", 60)], NOW, RULES)
    until = NOW - timedelta(seconds=60) + timedelta(seconds=FIRST)
    assert found == {KEY: Quarantine("vast", "m-12", "o-7", 1, "no beat", until)}


def test_holds_a_machine_for_the_second_step_after_two_strikes() -> None:
    rows = [strike("h1", 2 * FIRST), strike("h2", 60, reason="slow start")]
    found = quarantined(rows, NOW, RULES)[KEY]
    assert (found.strikes, found.reason) == (2, "slow start")
    assert found.until == NOW - timedelta(seconds=60) + timedelta(seconds=SECOND)


@pytest.mark.parametrize("count", [3, 5])
def test_holds_a_machine_for_the_last_step_after_three_or_more_strikes(count: int) -> None:
    rows = [strike(f"h{i}", 60 + i) for i in range(count)]
    found = quarantined(rows, NOW, RULES)[KEY]
    assert found.strikes == count
    assert found.until == NOW - timedelta(seconds=60) + timedelta(seconds=THIRD)


def test_holds_a_machine_for_the_last_step_from_an_operator_strike() -> None:
    rows = [strike("operator-1", 2 * FIRST, reason="operator", owner=None)]
    found = quarantined(rows, NOW, RULES)[KEY]
    assert found.until == NOW - timedelta(seconds=2 * FIRST) + timedelta(seconds=THIRD)
    assert (found.strikes, found.reason, found.owner) == (1, "operator", None)


def test_keeps_the_later_end_when_a_fleet_strike_follows_an_operator_strike() -> None:
    old = THIRD - 3600
    rows = [strike("operator-1", old, reason="operator"), strike("h1", 60)]
    found = quarantined(rows, NOW, RULES)[KEY]
    assert found.until == NOW - timedelta(seconds=60) + timedelta(seconds=SECOND)
    assert found.reason == "no beat"


def test_counts_nothing_for_a_cleared_strike() -> None:
    rows = [strike("h1", 120, cleared_at=NOW), strike("h2", 60)]
    found = quarantined(rows, NOW, RULES)[KEY]
    assert found.strikes == 1
    assert found.until == NOW - timedelta(seconds=60) + timedelta(seconds=FIRST)
    assert quarantined([strike("h1", 60, cleared_at=NOW)], NOW, RULES) == {}


def test_counts_nothing_for_a_strike_older_than_the_window() -> None:
    rules = QuarantineRules(window_seconds=3600)
    rows = [strike("h1", 3601), strike("h2", 60)]
    assert quarantined(rows, NOW, rules)[KEY].strikes == 1


def test_frees_a_machine_when_its_quarantine_ends() -> None:
    assert quarantined([strike("h1", FIRST)], NOW, RULES) == {}
    assert KEY in quarantined([strike("h1", FIRST - 1)], NOW, RULES)


def test_keeps_the_strikes_of_two_machines_apart() -> None:
    rows = [strike("h1", 60), strike("h2", 60, machine="m-13"), strike("h3", 60, provider="other")]
    found = quarantined(rows, NOW, RULES)
    assert sorted(found) == [("other", "m-12"), ("vast", "m-12"), ("vast", "m-13")]
    assert {q.strikes for q in found.values()} == {1}


def test_puts_no_machine_in_quarantine_with_no_steps() -> None:
    rows = [strike("h1", 60), strike("operator-1", 60, reason="operator")]
    assert quarantined(rows, NOW, QuarantineRules(steps=())) == {}


def test_uses_the_last_step_when_the_rules_hold_fewer_steps_than_strikes() -> None:
    rows = [strike("h1", 90), strike("h2", 60)]
    found = quarantined(rows, NOW, QuarantineRules(steps=(600.0,)))[KEY]
    assert found.until == NOW - timedelta(seconds=60) + timedelta(seconds=600)


@pytest.mark.parametrize(
    ("reason", "expected"),
    [(NO_BEAT, "no beat"), (PROVIDER_DEAD, "provider dead"), (SLOW_START, "slow start")],
)
def test_gives_a_strike_to_a_host_that_ends_unready_for_a_machine_reason(
    reason: str, expected: str
) -> None:
    assert strike_reason(ended(reason)) == expected


@pytest.mark.parametrize(
    "reason",
    ["lw fleet release", "fleet down", "budget", "create failed: gpu.provider.refused", None],
)
def test_gives_no_strike_for_a_reason_that_is_no_fault_of_the_machine(reason: str | None) -> None:
    assert strike_reason(ended(reason)) is None


@pytest.mark.parametrize("reason", [NO_BEAT, PROVIDER_DEAD, SLOW_START, "fleet down"])
def test_gives_no_strike_to_a_host_that_was_ready(reason: str) -> None:
    assert strike_reason(ended(reason, ready_at=NOW)) is None


@pytest.mark.parametrize("reason", [NO_BEAT, PROVIDER_DEAD, SLOW_START, "fleet down"])
def test_gives_no_strike_to_a_host_that_names_no_machine(reason: str) -> None:
    assert strike_reason(ended(reason, provider_machine=None)) is None

"""The default classify of ``ctx.effect`` and the ledger row shape."""

from __future__ import annotations

from dataclasses import dataclass

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import (
    CHECK_LEASE_MS,
    ESCALATED,
    EffectOptions,
    EffectSettings,
    check_fail_source,
    default_classify,
)
from launchwright.queue.services.effects import (
    EFFECT_STATES,
    FAIL_SOURCES,
    MAX_EFFECT_RESULT_BYTES,
    POLICIES,
    effect_of,
)

from ...support.effect_moves import CONTRACT


@dataclass
class Response:
    status_code: int


class HttpError(Exception):
    def __init__(self, status: int) -> None:
        super().__init__(f"HTTP {status}")
        self.response = Response(status)


@pytest.mark.parametrize(
    ("error", "verdict"),
    [
        (HttpError(400), "refused"),
        (HttpError(422), "refused"),
        (HttpError(499), "refused"),
        (HttpError(408), "unclear"),
        (HttpError(500), "unclear"),
        (HttpError(503), "unclear"),
        (TimeoutError("read"), "unclear"),
        (ConnectionResetError("reset"), "unclear"),
    ],
)
def test_treats_every_doubt_as_unclear(error: Exception, verdict: str) -> None:
    assert default_classify(error) == verdict


def test_refuses_an_unknown_policy() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        EffectOptions(policy="twice")  # type: ignore[arg-type]
    assert caught.value.code == "queue.effect.policy"


def test_reads_a_null_job_id_as_none() -> None:
    row = {
        "id": "0190f0f0-0000-7000-8000-000000000001",
        "job_id": None,
        "name": "mail.send",
        "key": "evt:listener",
        "state": "submitted",
        "policy": "reconcile",
        "payload": None,
        "result": None,
        "last_error": None,
        "calls": 1,
        "checks": 0,
        "next_check_at": None,
        "holder": "outbox:listener",
    }
    assert effect_of(row).job_id is None


@pytest.mark.parametrize("source", ["reserved", "confirmed", "failed"])
def test_refuses_a_move_to_failed_from_a_state_the_contract_does_not_allow(source: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        check_fail_source(source)
    assert caught.value.code == "queue.effect.source"


def test_keeps_the_states_and_limits_of_the_effects_contract() -> None:
    rules = CONTRACT["x-rules"]
    policies = {k for k in rules["policies"] if k != "default"}
    found = (EFFECT_STATES, set(POLICIES), EffectOptions().policy, MAX_EFFECT_RESULT_BYTES)
    want = (tuple(CONTRACT["enum"]), policies, rules["policies"]["default"])
    assert found == (*want, rules["result"]["maxBytes"])


def test_keeps_the_reconcile_defaults_of_the_effects_contract() -> None:
    reconcile, settings = CONTRACT["x-rules"]["reconcile"], EffectSettings()
    assert (settings.reconcile_seconds, settings.max_checks, ESCALATED.name) == (
        reconcile["reconcileSeconds"],
        reconcile["maxChecks"],
        reconcile["escalationEvent"],
    )
    assert (settings.orphan_seconds, CHECK_LEASE_MS) == (
        reconcile["orphanSeconds"],
        reconcile["checkLeaseSeconds"] * 1000,
    )


def test_fails_an_effect_only_from_the_sources_of_the_contract() -> None:
    sources = {t["from"] for t in CONTRACT["x-transitions"] if t["to"] == "failed"}
    assert set(FAIL_SOURCES) == sources

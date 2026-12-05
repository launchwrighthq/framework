"""The ledger row of one attempt: the stop reason of the answer, with and without a failed check."""

import logging

from launchwright.llm import LlmError, MemoryLedger, Usage
from launchwright.llm.drivers.chat.contract import StopReason
from launchwright.llm.services.attempt_ledger import AttemptLedger
from launchwright.llm.services.attempt_types import AttemptPlace, CallOptions, Outcome, RowBase
from launchwright.llm.services.profiles import Profile
from launchwright.testing import FakeClock

BASE = RowBase(task="summarize", request_chars=12, opts=CallOptions())
PLACE = AttemptPlace(
    profile=Profile(name="a", driver="fake", default_model="fake-small"),
    model="fake-small",
    position=0,
    attempt=1,
)


def _setup() -> tuple[AttemptLedger, MemoryLedger, FakeClock]:
    ledger = MemoryLedger()
    clock = FakeClock()
    return AttemptLedger(ledger, None, logging.getLogger("test"), clock), ledger, clock


def _outcome(stop_reason: StopReason | None) -> Outcome:
    return Outcome(None, Usage(input_tokens=10, output_tokens=5), "fake-small", 5, stop_reason)


async def test_records_max_tokens_for_an_answer_that_stops_at_the_limit() -> None:
    attempts, ledger, clock = _setup()
    await attempts.record(BASE, PLACE, clock.now(), _outcome("max_tokens"), None)
    assert (ledger.rows[0].status, ledger.rows[0].stop_reason) == ("ok", "max_tokens")


async def test_keeps_the_stop_reason_of_an_answer_that_fails_its_check() -> None:
    attempts, ledger, clock = _setup()
    err = LlmError("refusal", "The model refused the request.", driver="fake")
    await attempts.record(BASE, PLACE, clock.now(), _outcome("refusal"), err)
    row = ledger.rows[0]
    assert (row.status, row.error_kind, row.stop_reason) == ("error", "refusal", "refusal")


async def test_records_no_stop_reason_for_an_attempt_without_an_answer() -> None:
    attempts, ledger, clock = _setup()
    err = LlmError("server", "HTTP 500", status=500, driver="fake")
    await attempts.record(BASE, PLACE, clock.now(), None, err)
    row = ledger.rows[0]
    assert (row.status, row.http_status, row.stop_reason) == ("error", 500, None)

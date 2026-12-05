from datetime import UTC, datetime

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.observe import FakeLogDriver, LogRecord, log_budget


class StepClock:
    def __init__(self) -> None:
        self.seconds = 1000.0

    def now(self) -> datetime:
        return datetime.fromtimestamp(self.seconds, UTC)

    def timestamp(self) -> float:
        return self.seconds

    async def sleep(self, seconds: float) -> None:
        self.seconds += seconds


def info(msg: str) -> LogRecord:
    return LogRecord("info", msg)


def test_writes_the_summary_at_the_first_line_after_the_window() -> None:
    inner, clock = FakeLogDriver(), StepClock()
    budget = log_budget(inner, 1, 1000, clock=clock)
    for _ in range(3):
        budget.write(info("retrying"))
    clock.seconds += 1.0
    budget.write(info("retrying"))
    assert [(ln.level, ln.msg) for ln in inner.lines] == [
        ("info", "retrying"),
        ("warn", "retrying suppressed 2 lines"),
        ("info", "retrying"),
    ]
    assert inner.lines[1].fields["suppressed"] == 2


def test_counts_each_key_on_its_own() -> None:
    inner = FakeLogDriver()
    budget = log_budget(inner, 1, 60_000, clock=StepClock())
    for msg in ("a", "b", "a", "b"):
        budget.write(info(msg))
    assert [ln.msg for ln in inner.lines] == ["a", "b"]


def test_redacts_a_secret_value_of_the_key_in_the_summary_line() -> None:
    inner = FakeLogDriver()
    budget = log_budget(inner, 1, 60_000, clock=StepClock())
    for _ in range(2):
        budget.write(LogRecord("warn", "login failed password=hunter2"))
    budget.flush()
    summary = inner.lines[1]
    assert summary.msg == "login failed password=[redacted] suppressed 1 lines"
    assert summary.fields["budgetKey"] == "login failed password=[redacted]"


def test_refuses_a_budget_below_one_line() -> None:
    with pytest.raises(LaunchwrightError) as error:
        log_budget(FakeLogDriver(), 0, 1000)
    assert error.value.code == "observe.budget.invalid"

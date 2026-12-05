"""The flush count of the fake log driver."""

from launchwright.observe import FakeLogDriver, LogRecord


def test_counts_each_flush_call_and_keeps_the_lines() -> None:
    driver = FakeLogDriver()
    driver.write(LogRecord(level="info", msg="job done"))
    assert driver.flushes == 0
    driver.flush()
    driver.flush()
    assert (driver.flushes, [line.msg for line in driver.lines]) == (2, ["job done"])

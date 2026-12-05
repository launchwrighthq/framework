import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.observe import FakeLogDriver, LogRecord


def test_counts_each_flush_call_and_keeps_the_lines() -> None:
    driver = FakeLogDriver()
    driver.write(LogRecord(level="info", msg="job done"))
    assert driver.flushes == 0
    driver.flush()
    driver.flush()
    assert (driver.flushes, [line.msg for line in driver.lines]) == (2, ["job done"])


def test_raises_on_the_first_flushes_that_flush_failures_names() -> None:
    driver = FakeLogDriver(flush_failures=2)
    codes = []
    for _ in range(2):
        with pytest.raises(LaunchwrightError) as failure:
            driver.flush()
        codes.append(failure.value.code)
    driver.flush()
    assert (codes, driver.flushes, driver.flush_failures) == (["observe.log.send"] * 2, 3, 0)

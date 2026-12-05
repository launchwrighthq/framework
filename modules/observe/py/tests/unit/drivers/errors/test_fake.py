import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.observe import FakeErrorTracker


async def test_counts_each_flush_call_and_keeps_the_events() -> None:
    tracker = FakeErrorTracker()
    await tracker.capture(ValueError("boom"))
    assert tracker.flushes == 0
    await tracker.flush()
    await tracker.flush()
    assert (tracker.flushes, len(tracker.events)) == (2, 1)


async def test_raises_on_the_first_flushes_that_flush_failures_names() -> None:
    tracker = FakeErrorTracker(flush_failures=2)
    codes = []
    for _ in range(2):
        with pytest.raises(LaunchwrightError) as failure:
            await tracker.flush()
        codes.append(failure.value.code)
    await tracker.flush()
    assert (codes, tracker.flushes, tracker.flush_failures) == (["observe.errors.send"] * 2, 3, 0)

"""The flush count of the fake error tracker."""

from launchwright.observe import FakeErrorTracker


async def test_counts_each_flush_call_and_keeps_the_events() -> None:
    tracker = FakeErrorTracker()
    await tracker.capture(ValueError("boom"))
    assert tracker.flushes == 0
    await tracker.flush()
    await tracker.flush()
    assert (tracker.flushes, len(tracker.events)) == (2, 1)

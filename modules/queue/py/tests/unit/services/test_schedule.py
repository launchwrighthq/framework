from datetime import UTC, datetime

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.queue import Scheduler, next_run, slot_key

FRI = datetime(2026, 11, 13, 10, 7, 30, tzinfo=UTC)


@pytest.mark.parametrize(
    ("cron", "after", "expect"),
    [
        ("*/15 * * * *", FRI, datetime(2026, 11, 13, 10, 15, tzinfo=UTC)),
        ("0 9 * * 1", FRI, datetime(2026, 11, 16, 9, 0, tzinfo=UTC)),
        ("0 0 1 1 *", FRI, datetime(2027, 1, 1, 0, 0, tzinfo=UTC)),
        ("*/10 * * * * *", FRI, datetime(2026, 11, 13, 10, 7, 40, tzinfo=UTC)),
        (
            "0 12 13 * 5",
            datetime(2026, 11, 13, 12, tzinfo=UTC),
            datetime(2026, 11, 20, 12, tzinfo=UTC),
        ),
        ("0 8 * jan,jul mon-fri", FRI, datetime(2027, 1, 1, 8, 0, tzinfo=UTC)),
        ("0 0 * * 7", FRI, datetime(2026, 11, 15, 0, 0, tzinfo=UTC)),
        (
            "0 * * * *",
            datetime(2026, 11, 13, 10, tzinfo=UTC),
            datetime(2026, 11, 13, 11, tzinfo=UTC),
        ),
        ("30 2-4/2 * * *", FRI, datetime(2026, 11, 14, 2, 30, tzinfo=UTC)),
    ],
)
def test_gives_the_next_due_time_after_a_moment(
    cron: str, after: datetime, expect: datetime
) -> None:
    assert next_run(cron, after) == expect


@pytest.mark.parametrize("cron", ["61 * * * *", "* * *", "0 0 30 2 *", "*/0 * * * *", "x * * * *"])
def test_refuses_a_cron_that_gives_no_time(cron: str) -> None:
    with pytest.raises(LaunchwrightError) as info:
        next_run(cron, FRI)
    assert info.value.code == "queue.schedule.cron"


def test_names_a_slot_as_the_ts_scheduler_does() -> None:
    slot = datetime(2026, 11, 13, 4, 0, tzinfo=UTC)
    assert slot_key("nightly", slot) == "schedule:nightly:2026-11-13T04:00:00.000Z"


def test_refuses_a_schedule_per_tenant_with_no_source_of_tenants() -> None:
    async def dispatch(kind: str, dedupe_key: str) -> str:
        return dedupe_key

    s = Scheduler("postgresql://unused", dispatch)
    with pytest.raises(LaunchwrightError) as info:
        s.add("digest", "0 6 * * *", "py.digest", tenants="each")
    assert info.value.code == "queue.schedule.tenants"
    assert info.value.context == {"schedule": "digest"}

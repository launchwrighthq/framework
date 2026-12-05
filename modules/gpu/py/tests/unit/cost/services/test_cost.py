"""Cost: machine minutes times price, call rows and the monthly summary."""

from __future__ import annotations

from datetime import UTC, datetime

from launchwright.gpu.cost import CostLine, cost_minor

from ....support.fleet import Clock, fleet, plan


def test_cost_rounds_half_up() -> None:
    assert cost_minor(90, 3600) == 90
    assert cost_minor(90, 60) == 2  # 1.5 cents
    assert cost_minor(90, 0) == 0
    assert cost_minor(1, 1799) == 0


async def test_monthly_summary_splits_a_host_at_the_month_end() -> None:
    clock = Clock(datetime(2026, 10, 31, 23, 0, tzinfo=UTC))
    f = fleet(plan(), clock)
    [host] = await f.rent("speech")
    clock.advance(hours=2)
    await f.release(host.id)
    october = await f.meter.monthly_summary(2026, 10)
    november = await f.meter.monthly_summary(2026, 11)
    assert october == [
        CostLine("gpu", "fake/a100", "2026-10", 60.0, "machine-minute", 90, "USD", "metered")
    ]
    assert november[0].quantity == 60.0
    assert november[0].amount_minor == 90
    assert november[0].basis == "metered"


async def test_a_call_row_attributes_machine_time_to_a_service() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    [host] = await f.rent("speech")
    row = await f.meter.record_call(host, "speech.transcribe", "job-1", 120.0)
    assert (row.kind, row.amount_minor, row.service) == ("call", 3, "speech.transcribe")
    totals = await f.meter.calls_by_service(clock.now.replace(hour=0), clock.advance(seconds=1))
    assert totals == {"speech.transcribe:USD": 3}

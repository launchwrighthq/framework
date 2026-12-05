import asyncio
from datetime import UTC, datetime

import dishka
import pytest
from launchwright.kernel import Clock, SystemClock, make_container


async def _resolve(container: dishka.AsyncContainer) -> Clock:
    return await container.get(Clock)


def test_container_provides_the_system_clock() -> None:
    container = make_container([], {})
    assert isinstance(asyncio.run(_resolve(container)), SystemClock)


def test_clock_reads_an_aware_utc_datetime_and_seconds() -> None:
    clock = SystemClock()
    now = clock.now()
    assert now.tzinfo is UTC
    assert abs(now.timestamp() - clock.timestamp()) < 5
    assert abs((datetime.now(UTC) - now).total_seconds()) < 5


def test_system_clock_sleeps_and_can_be_cancelled() -> None:
    clock = SystemClock()

    async def run() -> None:
        await clock.sleep(0.001)
        task = asyncio.ensure_future(clock.sleep(5))
        await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(run())

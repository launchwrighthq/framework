import asyncio
import threading
from collections.abc import Iterator

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.observe import HttpRequest, HttpResponse, LogRecord, VictoriaLogsDriver


class SlowEndpoint:
    """A blocking transport that holds every request until the test releases it."""

    def __init__(self) -> None:
        self.released = threading.Event()
        self.calls = 0

    def __call__(self, request: HttpRequest) -> HttpResponse:
        self.calls += 1
        self.released.wait()
        return HttpResponse(204, b"")


@pytest.fixture
def slow() -> Iterator[SlowEndpoint]:
    endpoint = SlowEndpoint()
    yield endpoint
    endpoint.released.set()


def driver(endpoint: SlowEndpoint, **cfg: object) -> VictoriaLogsDriver:
    return VictoriaLogsDriver(
        {"url": "http://victorialogs:9428", "batchSize": 10, "flushMs": 0, **cfg},
        transport=endpoint,
    )


async def test_keeps_the_event_loop_free_while_the_endpoint_is_slow(slow: SlowEndpoint) -> None:
    loop = asyncio.get_running_loop()
    d = driver(slow)
    lags: list[float] = []

    async def handler() -> None:
        for i in range(1000):
            d.write(LogRecord("info", "line", fields={"i": i}))
            if i % 100 == 99:
                before = loop.time()
                await asyncio.sleep(0)
                lags.append(loop.time() - before)

    before = loop.time()
    await handler()
    total = loop.time() - before
    # 50 ms is the bound on event loop lag for 1,000 lines.
    assert total < 0.05
    assert max(lags) < 0.05
    assert d.pending_lines >= 1000 - 10


def test_drops_the_oldest_lines_when_the_queue_is_full(slow: SlowEndpoint) -> None:
    max_lines = 50
    d = driver(slow, maxLines=max_lines, batchSize=1000)
    for i in range(80):
        d.write(LogRecord("info", f"line {i}"))
    assert d.pending_lines == max_lines
    assert d.dropped_lines == 80 - max_lines


def test_flush_raises_observe_log_flush_after_its_deadline(slow: SlowEndpoint) -> None:
    d = driver(slow)
    d.write(LogRecord("info", "x"))
    with pytest.raises(LaunchwrightError) as info:
        d._batch.flush(deadline_s=0.05)
    assert info.value.code == "observe.log.flush"
    assert info.value.context["driver"] == "victorialogs"

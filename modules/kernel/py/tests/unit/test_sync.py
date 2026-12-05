import asyncio
from collections.abc import Iterator
from typing import Any, ClassVar

import pytest
from launchwright.kernel import (
    BaseDriver,
    DriverFactory,
    LaunchwrightError,
    Manager,
    Sync,
    SyncRunner,
    run_sync,
    to_sync,
)


class Counter(BaseDriver):
    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("counter", "1", [])
        self.loops: list[asyncio.AbstractEventLoop] = []

    async def bump(self, by: int) -> int:
        self.loops.append(asyncio.get_running_loop())
        await asyncio.sleep(0)
        return len(self.loops) * by


class CounterManager(Manager[Counter]):
    kind: ClassVar[str] = "counter"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {"counter": Counter}
    label = "counters"

    async def bump(self, by: int) -> int:
        return await self.driver().bump(by)

    async def fail(self) -> None:
        raise LaunchwrightError("counter.failed", "the counter failed")


@pytest.fixture
def runner() -> Iterator[SyncRunner]:
    r = SyncRunner()
    yield r
    r.close()


def test_runs_each_async_method_on_one_loop(runner: SyncRunner) -> None:
    manager = CounterManager({"default": "counter"})
    facade = manager.sync(runner)
    assert facade.bump(2) == 2
    assert facade.bump(2) == 4
    loops = manager.driver().loops
    assert loops[0] is loops[1]


def test_passes_plain_attributes_and_methods_through(runner: SyncRunner) -> None:
    facade = CounterManager({"default": "counter"}).sync(runner)
    assert facade.label == "counters"
    assert facade.driver().name == "counter"


def test_runs_a_driver_call_through_a_view_of_the_driver(runner: SyncRunner) -> None:
    manager = CounterManager({"default": "counter"})
    assert to_sync(manager.driver(), runner=runner).bump(5) == 5


def test_raises_the_error_of_the_coroutine(runner: SyncRunner) -> None:
    facade = CounterManager({"default": "counter"}).sync(runner)
    with pytest.raises(LaunchwrightError) as info:
        facade.fail()
    assert info.value.code == "counter.failed"


async def test_refuses_a_blocking_call_inside_a_running_loop() -> None:
    manager = CounterManager({"default": "counter"})
    with pytest.raises(LaunchwrightError) as info:
        run_sync(manager.bump(1))
    assert info.value.code == "kernel.sync.in_loop"
    assert manager.driver().loops == []


def test_starts_a_new_loop_after_close(runner: SyncRunner) -> None:
    manager = CounterManager({"default": "counter"})
    manager.sync(runner).bump(1)
    runner.close()
    assert manager.sync(runner).bump(1) == 2
    loops = manager.driver().loops
    assert loops[0] is not loops[1]


def test_gives_the_to_sync_view_of_the_manager(runner: SyncRunner) -> None:
    manager = CounterManager({"default": "counter"})
    view = manager.sync(runner)
    assert isinstance(view, Sync)
    assert view.target is manager

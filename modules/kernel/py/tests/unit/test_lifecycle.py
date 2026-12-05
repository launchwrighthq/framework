import asyncio
import logging
import signal
from typing import Protocol

import pytest
from launchwright.kernel import (
    BootContext,
    Clock,
    DrainContext,
    DrainHook,
    KernelLifecycleSettings,
    LaunchwrightError,
    Lifecycle,
    Provider,
    make_container,
    stop_container,
)
from launchwright.kernel.lifecycle import EXIT_AGAIN, STOP_SIGNALS, run_until_signal

from ..support.signals import send, send_on

log = logging.getLogger("test.lifecycle")


class StepClock(Clock, Protocol):
    async def advance(self, seconds: float) -> None: ...


def times(lame_duck_ms: int = 0, drain_ms: int = 1_000) -> KernelLifecycleSettings:
    return KernelLifecycleSettings(lame_duck_ms=lame_duck_ms, drain_ms=drain_ms)


async def test_a_hold_keeps_the_app_starting_until_its_release() -> None:
    lifecycle = Lifecycle()
    release = lifecycle.hold("config.first-load")
    lifecycle.mark_booted()
    waiter = asyncio.create_task(lifecycle.when_ready())
    await asyncio.sleep(0)
    assert (lifecycle.state, lifecycle.holds) == ("starting", ("config.first-load",))
    release()
    assert await waiter is True
    assert lifecycle.ready is True


def test_a_hold_cannot_open_after_the_start() -> None:
    lifecycle = Lifecycle()
    lifecycle.mark_booted()
    with pytest.raises(LaunchwrightError) as info:
        lifecycle.hold("late")
    assert info.value.code == "kernel.lifecycle.hold"


async def test_the_drain_runs_each_hook_after_the_lame_duck_window(clock: StepClock) -> None:
    lifecycle = Lifecycle()
    lifecycle.mark_booted()
    seen: list[tuple[str, float]] = []

    async def hook(ctx: DrainContext) -> None:
        seen.append((lifecycle.state, ctx.deadline - clock.timestamp()))

    lifecycle.on_drain("worker", hook)
    drain = asyncio.create_task(lifecycle.drain(times(lame_duck_ms=50), log, clock))
    await clock.advance(0.04)
    assert (seen, lifecycle.draining) == ([], True)
    await clock.advance(0.01)
    await drain
    assert seen == [("draining", 1.0)]


async def test_the_drain_cancels_a_hook_at_the_deadline(clock: StepClock) -> None:
    lifecycle = Lifecycle()
    cancelled: list[bool] = []

    async def slow(_ctx: DrainContext) -> None:
        try:
            await clock.sleep(10)
        except asyncio.CancelledError:
            cancelled.append(True)
            raise

    lifecycle.on_drain("slow", slow)
    drain = asyncio.create_task(lifecycle.drain(times(drain_ms=30), log, clock))
    await clock.advance(0.03)
    await drain
    assert cancelled == [True]


async def test_the_drain_raises_after_every_hook_ends_when_one_fails(clock: StepClock) -> None:
    lifecycle = Lifecycle()
    ended: list[str] = []

    async def broken(_ctx: DrainContext) -> None:
        raise RuntimeError("socket closed")

    async def fine(_ctx: DrainContext) -> None:
        await clock.sleep(0.01)
        ended.append("fine")

    lifecycle.on_drain("broken", broken)
    lifecycle.on_drain("fine", fine)
    drain = asyncio.create_task(lifecycle.drain(times(), log, clock))
    await clock.advance(0.01)
    with pytest.raises(LaunchwrightError) as info:
        await drain
    assert (info.value.code, info.value.context, ended) == (
        "kernel.drain",
        {"hooks": ["broken"]},
        ["fine"],
    )


def test_refuses_a_second_drain_hook_of_one_name() -> None:
    lifecycle = Lifecycle()

    async def hook(_ctx: DrainContext) -> None:
        return None

    lifecycle.on_drain("worker", hook)
    with pytest.raises(LaunchwrightError) as info:
        lifecycle.on_drain("worker", hook)
    assert info.value.code == "kernel.lifecycle.duplicate"


drained: list[str] = []


class WorkerProvider(Provider):
    name = "worker"

    def register(self, app: BootContext) -> None:
        async def finish(_ctx: DrainContext) -> None:
            drained.append("worker")

        app.lifecycle.on_drain("worker", finish)


async def test_stop_container_drains_and_then_closes_the_container() -> None:
    drained.clear()
    settings = {"kernel": {"lifecycle": {"lameDuckMs": 0, "drainMs": 1000}}}
    container = make_container([WorkerProvider()], settings, announce=False)
    lifecycle = await container.get(Lifecycle)
    assert lifecycle.state == "running"
    await stop_container(container)
    assert (drained, lifecycle.state) == (["worker"], "stopped")


class JobProvider(Provider):
    name = "job"

    def __init__(self, hook: DrainHook) -> None:
        super().__init__()
        self._hook = hook

    def register(self, app: BootContext) -> None:
        app.lifecycle.on_drain("job", self._hook)


async def stop_on_signal(
    hook: DrainHook, sig: signal.Signals = signal.SIGTERM
) -> tuple[SystemExit, Lifecycle]:
    settings = {"kernel": {"lifecycle": {"lameDuckMs": 0, "drainMs": 600_000}}}
    container = make_container([JobProvider(hook)], settings, announce=False)
    lifecycle = await container.get(Lifecycle)
    with (
        send_on(await container.get(logging.Logger), "kernel.signal.wait", sig),
        pytest.raises(SystemExit) as info,
    ):
        await run_until_signal(container)
    return info.value, lifecycle


@pytest.mark.parametrize("sig", [signal.SIGTERM, signal.SIGINT])
async def test_run_until_signal_drains_on_the_first_signal_and_exits_0(
    sig: signal.Signals,
) -> None:
    finished: list[str] = []

    async def job(_ctx: DrainContext) -> None:
        finished.append("job")

    stopped, lifecycle = await stop_on_signal(job, sig)
    assert (stopped.code, finished, lifecycle.state) == (0, ["job"], "stopped")


async def test_run_until_signal_cancels_the_drain_on_a_second_signal() -> None:
    cancelled: list[bool] = []

    async def stuck(_ctx: DrainContext) -> None:
        send(signal.SIGINT)
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            cancelled.append(True)
            raise

    stopped, lifecycle = await stop_on_signal(stuck)
    assert (stopped.code, cancelled, lifecycle.state) == (EXIT_AGAIN, [True], "stopped")


async def test_run_until_signal_exits_1_with_the_drain_error() -> None:
    async def broken(_ctx: DrainContext) -> None:
        raise RuntimeError("socket closed")

    stopped, _ = await stop_on_signal(broken)
    cause = stopped.__cause__
    assert isinstance(cause, LaunchwrightError)
    assert (stopped.code, cause.code) == (1, "kernel.drain")


async def test_run_until_signal_puts_the_old_handlers_back() -> None:
    before = {sig: signal.getsignal(sig) for sig in STOP_SIGNALS}

    async def job(_ctx: DrainContext) -> None:
        return None

    await stop_on_signal(job)
    assert {sig: signal.getsignal(sig) for sig in STOP_SIGNALS} == before


async def test_run_until_signal_falls_back_where_the_loop_has_no_signal_handlers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def no_handlers(*_args: object) -> None:
        raise NotImplementedError

    monkeypatch.setattr(asyncio.get_running_loop(), "add_signal_handler", no_handlers)
    finished: list[str] = []

    async def job(_ctx: DrainContext) -> None:
        finished.append("job")

    stopped, _ = await stop_on_signal(job)
    assert (stopped.code, finished) == (0, ["job"])

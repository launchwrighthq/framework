import asyncio
import threading
from collections.abc import AsyncIterator, Generator, Iterator
from types import TracebackType
from typing import Self

import pytest
from launchwright.kernel import LaunchwrightError, Sync, SyncRunner, has_async_methods, to_sync


class Sink:
    def __init__(self) -> None:
        self.chunks: list[bytes] = []
        self.closed = False

    async def write(self, chunk: bytes) -> None:
        self.chunks.append(chunk)


class Upload:
    def __init__(self, sink: Sink) -> None:
        self.sink = sink

    async def __aenter__(self) -> Sink:
        return self.sink

    async def __aexit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> None:
        self.sink.closed = True


class Pages:
    def __init__(self, items: list[str]) -> None:
        self.items = items

    def __aiter__(self) -> Self:
        return self

    async def __anext__(self) -> str:
        if not self.items:
            raise StopAsyncIteration
        return self.items.pop(0)


class Later:
    """An awaitable that is not a coroutine."""

    def __init__(self, value: str) -> None:
        self.value = value

    def __await__(self) -> Generator[None, None, str]:
        yield from asyncio.sleep(0).__await__()
        return self.value


class Mailbox:
    label = "inbox"

    def __init__(self) -> None:
        self.sink = Sink()
        self.cancelled = threading.Event()

    async def count(self, by: int) -> int:
        await asyncio.sleep(0)
        return by * 2

    async def messages(self, alias: str) -> AsyncIterator[str]:
        for n in range(3):
            yield f"{alias}-{n}"

    async def pages(self) -> Pages:
        return Pages(["a", "b"])

    def upload(self) -> Upload:
        return Upload(self.sink)

    def name(self) -> str:
        return "plain"

    def later(self, value: str) -> Later:
        return Later(value)

    async def hang(self) -> None:
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            self.cancelled.set()
            raise

    async def fail(self) -> None:
        raise TimeoutError("the provider timed out")


class Poller:
    """A service with a coroutine method named ``run``, as a polling reader has."""

    def __init__(self) -> None:
        self.intervals: list[float] = []

    async def run(self, interval: float) -> str:
        await asyncio.sleep(0)
        self.intervals.append(interval)
        return "stopped"


class Stalled:
    """An async iterator whose first step never ends."""

    def __init__(self, mailbox: Mailbox) -> None:
        self.mailbox = mailbox

    def __aiter__(self) -> Self:
        return self

    async def __anext__(self) -> str:
        await self.mailbox.hang()
        return "never"


@pytest.fixture
def runner() -> Iterator[SyncRunner]:
    r = SyncRunner()
    yield r
    r.close()


def test_blocks_on_a_coroutine_method_until_it_ends(runner: SyncRunner) -> None:
    assert to_sync(Mailbox(), runner=runner).count(4) == 8


def test_blocks_on_a_coroutine_method_named_run(runner: SyncRunner) -> None:
    poller = Poller()
    assert to_sync(poller, runner=runner).run(5.0) == "stopped"
    assert poller.intervals == [5.0]


def test_turns_an_async_generator_into_an_iterator(runner: SyncRunner) -> None:
    assert list(to_sync(Mailbox(), runner=runner).messages("ops")) == ["ops-0", "ops-1", "ops-2"]


def test_turns_an_awaited_async_iterator_into_an_iterator(runner: SyncRunner) -> None:
    assert list(to_sync(Mailbox(), runner=runner).pages()) == ["a", "b"]


def test_turns_an_async_context_manager_into_a_context_manager(runner: SyncRunner) -> None:
    mailbox = Mailbox()
    with to_sync(mailbox, runner=runner).upload() as sink:
        sink.write(b"one")
        assert mailbox.sink.closed is False
    assert mailbox.sink.chunks == [b"one"]
    assert mailbox.sink.closed is True


def test_passes_a_plain_method_and_an_attribute_through(runner: SyncRunner) -> None:
    view = to_sync(Mailbox(), runner=runner)
    assert view.name() == "plain"
    assert view.label == "inbox"


def test_returns_the_first_view_when_wrapped_twice(runner: SyncRunner) -> None:
    mailbox = Mailbox()
    view = to_sync(mailbox, runner=runner)
    assert to_sync(view) is view
    assert view.target is mailbox


def test_raises_the_error_of_the_coroutine_unchanged(runner: SyncRunner) -> None:
    view = to_sync(Mailbox(), runner=runner, timeout=30)
    with pytest.raises(TimeoutError, match="the provider timed out"):
        view.fail()


def test_cancels_a_call_that_passes_the_timeout(runner: SyncRunner) -> None:
    mailbox = Mailbox()
    with pytest.raises(LaunchwrightError) as info:
        to_sync(mailbox, runner=runner, timeout=0.05).hang()
    assert info.value.code == "kernel.sync.timeout"
    assert mailbox.cancelled.wait() is True


def test_uses_the_timeout_of_the_runner_by_default(runner: SyncRunner) -> None:
    runner.timeout = 0.05
    with pytest.raises(LaunchwrightError) as info:
        to_sync(Mailbox(), runner=runner).hang()
    assert info.value.code == "kernel.sync.timeout"


async def test_refuses_a_view_call_inside_a_running_loop(runner: SyncRunner) -> None:
    with pytest.raises(LaunchwrightError) as info:
        to_sync(Mailbox(), runner=runner).count(1)
    assert info.value.code == "kernel.sync.in_loop"


def test_serves_a_coroutine_an_iterator_and_a_context_manager_through_one_view(
    runner: SyncRunner,
) -> None:
    mailbox = Mailbox()
    view = to_sync(mailbox, runner=runner)
    assert view.count(3) == 6
    assert list(view.messages("ops")) == ["ops-0", "ops-1", "ops-2"]
    with view.upload() as sink:
        sink.write(b"one")
    assert mailbox.sink.chunks == [b"one"]
    assert mailbox.sink.closed is True


def test_blocks_on_a_plain_method_that_returns_an_awaitable(runner: SyncRunner) -> None:
    assert to_sync(Mailbox(), runner=runner).later("done") == "done"


def test_returns_a_nested_async_object_as_it_is(runner: SyncRunner) -> None:
    mailbox = Mailbox()
    assert to_sync(mailbox, runner=runner).sink is mailbox.sink


def test_gives_a_new_view_of_the_same_target_for_a_new_timeout(runner: SyncRunner) -> None:
    mailbox = Mailbox()
    view = to_sync(mailbox, runner=runner)
    limited = to_sync(view, timeout=0.05)
    assert limited is not view
    assert limited.target is mailbox
    with pytest.raises(LaunchwrightError) as info:
        limited.hang()
    assert info.value.code == "kernel.sync.timeout"


def test_cancels_an_iterator_step_that_passes_the_timeout(runner: SyncRunner) -> None:
    mailbox = Mailbox()
    with pytest.raises(LaunchwrightError) as info:
        next(iter(to_sync(Stalled(mailbox), runner=runner, timeout=0.05)))
    assert info.value.code == "kernel.sync.timeout"
    assert mailbox.cancelled.wait() is True


async def test_refuses_an_iteration_inside_a_running_loop(runner: SyncRunner) -> None:
    items = to_sync(Mailbox(), runner=runner).messages("ops")
    with pytest.raises(LaunchwrightError) as info:
        next(iter(items))
    assert info.value.code == "kernel.sync.in_loop"


async def test_refuses_a_with_block_inside_a_running_loop(runner: SyncRunner) -> None:
    mailbox = Mailbox()
    with pytest.raises(LaunchwrightError) as info, to_sync(mailbox, runner=runner).upload():
        mailbox.sink.closed = True
    assert info.value.code == "kernel.sync.in_loop"
    assert mailbox.sink.closed is False


def test_finds_async_methods_on_a_class() -> None:
    assert has_async_methods(Mailbox()) is True
    assert has_async_methods(Sync(Mailbox())) is False
    assert has_async_methods("text") is False

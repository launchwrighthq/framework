"""The llama-cpp stream holds the model lock in a producer task, never across a ``yield``: a
consumer that stops reading blocks no other call, and calls on one model never overlap."""

import asyncio
import gc
import threading
import time
from collections.abc import Iterator
from typing import Any, ClassVar

import pytest
from launchwright.llm import ChatCall, DriverProfile, LlamaCppChatDriver, LlmError, UserMessage
from launchwright.llm.drivers.chat.contract import Finish, TextDelta

WORDS = 8
# A free run: more steps than any test takes.
FREE_STEPS = 10_000


class SlowLlama:
    """A stand-in model: each word, and each plain answer, takes one permit of ``steps`` in the
    worker thread. A test that holds the permits stops the model between two words, with no
    sleep. It records the most calls that ran at once, the chunks it gave and whether a stream
    was closed."""

    active = 0
    most: ClassVar[int] = 0
    given: ClassVar[int] = 0
    closed: ClassVar[list[bool]] = []
    guard = threading.Lock()
    steps = threading.Semaphore(FREE_STEPS)

    def __init__(self, **load: Any) -> None:
        pass

    @classmethod
    def reset(cls) -> None:
        cls.active, cls.most, cls.given, cls.closed = 0, 0, 0, []
        cls.steps = threading.Semaphore(FREE_STEPS)

    @classmethod
    def _enter(cls) -> None:
        with cls.guard:
            cls.active += 1
            cls.most = max(cls.most, cls.active)

    @classmethod
    def _leave(cls) -> None:
        with cls.guard:
            cls.active -= 1

    def create_chat_completion(self, **kwargs: Any) -> Any:
        if kwargs.get("stream"):
            return self._chunks()
        self._enter()
        try:
            SlowLlama.steps.acquire()
            return {
                "id": "local",
                "choices": [{"message": {"content": "done"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1},
            }
        finally:
            self._leave()

    def _chunks(self) -> Iterator[dict[str, Any]]:
        index = len(SlowLlama.closed)
        SlowLlama.closed.append(False)
        try:
            for i in range(WORDS):
                self._enter()
                try:
                    SlowLlama.steps.acquire()
                    SlowLlama.given += 1
                finally:
                    self._leave()
                finish = "stop" if i == WORDS - 1 else None
                yield {
                    "id": "local",
                    "choices": [{"delta": {"content": f"w{i} "}, "finish_reason": finish}],
                }
        finally:
            SlowLlama.closed[index] = True

    def tokenize(self, text: bytes, add_bos: bool = True, special: bool = False) -> list[int]:
        return list(range(len(text.split())))


def driver() -> LlamaCppChatDriver:
    SlowLlama.reset()
    return LlamaCppChatDriver(DriverProfile(name="local"), factory=SlowLlama)


CALL = ChatCall(model="/models/q.gguf", messages=[UserMessage("Count.")])


async def test_a_full_stream_gives_each_word_and_the_usage() -> None:
    d = driver()
    events = [e async for e in d.stream(CALL)]
    deltas = [e.delta for e in events if isinstance(e, TextDelta)]
    assert deltas == [f"w{i} " for i in range(WORDS)]
    finish = events[-1]
    assert isinstance(finish, Finish)
    assert finish.result.text == " ".join(f"w{i}" for i in range(WORDS))
    assert finish.result.usage.output_tokens == WORDS
    assert SlowLlama.closed == [True]


async def test_a_stream_read_once_does_not_block_a_second_call() -> None:
    d = driver()
    stalled = d.stream(CALL)
    assert isinstance(await anext(stalled), TextDelta)
    started = time.monotonic()
    result = await asyncio.wait_for(d.chat(CALL), timeout=30)
    assert result.text == "done"
    # The second call waits at most for the first generation, never for the stalled reader.
    assert time.monotonic() - started < 30
    assert SlowLlama.most == 1
    await stalled.aclose()


async def test_a_closed_stream_stops_the_generation_and_frees_the_lock() -> None:
    d = driver()
    # One permit: the model gives the first word, then waits in the worker thread.
    SlowLlama.steps = threading.Semaphore(1)
    stream = d.stream(CALL)
    await anext(stream)
    await stream.aclose()
    # The next word ends the generation, because the closed reader set its stop.
    SlowLlama.steps.release()
    await asyncio.wait_for(d._lock.acquire(), timeout=30)
    d._lock.release()
    assert SlowLlama.closed == [True]
    assert SlowLlama.given < WORDS


class BrokenLlama(SlowLlama):
    def create_chat_completion(self, **kwargs: Any) -> Any:
        raise RuntimeError("llama_decode returned -1")


async def test_a_model_error_reaches_the_reader_as_an_llm_error() -> None:
    d = LlamaCppChatDriver(DriverProfile(name="local"), factory=BrokenLlama)
    with pytest.raises(LlmError) as caught:
        [e async for e in d.stream(CALL)]
    assert caught.value.kind == "server"
    await asyncio.wait_for(d._lock.acquire(), timeout=30)
    d._lock.release()


async def test_an_abandoned_stream_frees_the_lock() -> None:
    d = driver()
    stream = d.stream(CALL)
    await anext(stream)
    del stream
    gc.collect()
    await asyncio.wait_for(d._lock.acquire(), timeout=30)
    d._lock.release()
    assert await asyncio.wait_for(d.chat(CALL), timeout=30)
    assert SlowLlama.most == 1

"""The three algorithms as pure functions. The TS twin is ``services/algorithm.mts``.

The memory and fake stores run them directly. The redis script and the database upsert do the
same steps atomically. Every store computes in the same order, so TS and Python agree.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Literal

Algorithm = Literal["fixed-window", "sliding-window", "token-bucket"]

ALGORITHM_TAG: dict[str, str] = {"fixed-window": "fw", "sliding-window": "sw", "token-bucket": "tb"}
"""The short tag of an algorithm in a bucket key and in the redis script."""


@dataclass(frozen=True)
class Step:
    """What a store needs to know to take from a bucket."""

    algorithm: Algorithm
    limit: int
    """Takes per window. For a token bucket: the refill per window."""
    window_ms: int
    capacity: int
    """The bucket size of a token bucket. Equal to ``limit`` for the window algorithms."""
    cost: int = 1
    """The units of this take. 0 reads the state."""


@dataclass(frozen=True)
class BucketState:
    """The stored state of one bucket. See ``algorithm.mts`` for the meaning per algorithm."""

    count: float
    prev: float
    start: int


@dataclass(frozen=True)
class StepResult:
    ok: bool
    state: BucketState


@dataclass(frozen=True)
class Outcome:
    remaining: int
    reset_at: int
    retry_after_ms: int


def window_start(now: int, window_ms: int) -> int:
    """The start of the window that holds ``now``."""
    return (now // window_ms) * window_ms


def sliding_used(prev: float, count: float, now: int, window_ms: int) -> float:
    """The takes that count in a sliding window at ``now``: ``prev * (W - elapsed) / W + count``."""
    return prev * (window_ms - (now - window_start(now, window_ms))) / window_ms + count


def refill_per_ms(s: Step) -> float:
    return s.limit / s.window_ms


def step(s: Step, state: BucketState | None, now: int) -> StepResult:
    """One take at ``now``. A refused take changes no count. ``state`` None is a new bucket."""
    if s.algorithm == "token-bucket":
        rate = refill_per_ms(s)
        tokens = (
            float(s.capacity)
            if state is None
            else min(float(s.capacity), state.count + max(0, now - state.start) * rate)
        )
        ok = tokens >= s.cost
        return StepResult(ok, BucketState(tokens - s.cost if ok else tokens, 0.0, now))
    ws = window_start(now, s.window_ms)
    count = 0.0
    prev = 0.0
    if state is not None and state.start == ws:
        count, prev = state.count, state.prev
    elif state is not None and state.start == ws - s.window_ms:
        prev = state.count
    if s.algorithm == "fixed-window":
        prev = 0.0
    used = sliding_used(prev, count, now, s.window_ms) if s.algorithm == "sliding-window" else count
    ok = used + s.cost <= s.limit
    return StepResult(ok, BucketState(count + s.cost if ok else count, prev, ws))


def keep_ms(s: Step, now: int) -> int:
    """How long a store keeps a bucket after a take at ``now``."""
    if s.algorithm == "token-bucket":
        return math.ceil(s.capacity / refill_per_ms(s)) + 1_000
    ws = window_start(now, s.window_ms)
    return (2 * s.window_ms if s.algorithm == "sliding-window" else s.window_ms) - (now - ws)


def outcome(s: Step, result: StepResult, now: int) -> Outcome:
    """The remaining takes, the time of a full bucket and the wait of a refused take."""
    state = result.state
    cost = max(1, s.cost)
    if s.algorithm == "token-bucket":
        rate = refill_per_ms(s)
        remaining = max(0, math.floor(state.count + 1e-9))
        reset_at = now + math.ceil(max(0.0, s.capacity - state.count) / rate)
        wait = 0 if result.ok else max(1, math.ceil((cost - state.count) / rate))
        return Outcome(remaining, reset_at, wait)
    ws = state.start
    if s.algorithm == "fixed-window":
        reset_at = ws + s.window_ms
        wait = 0 if result.ok else max(1, reset_at - now)
        return Outcome(max(0, s.limit - int(state.count)), reset_at, wait)
    used = sliding_used(state.prev, state.count, now, s.window_ms)
    remaining = max(0, math.floor(s.limit - used + 1e-9))
    reset_at = ws + 2 * s.window_ms if state.count > 0 else ws + s.window_ms
    if result.ok:
        return Outcome(remaining, reset_at, 0)
    if state.count + cost <= s.limit and state.prev > 0:
        at = ws + s.window_ms - (s.limit - state.count - cost) * s.window_ms / state.prev
    else:
        x = (
            max(0.0, s.window_ms - (s.limit - cost) * s.window_ms / state.count)
            if state.count > 0
            else 0.0
        )
        at = ws + s.window_ms + x
    return Outcome(remaining, reset_at, max(1, math.ceil(at - now)))


def with_cost(s: Step, cost: int) -> Step:
    return replace(s, cost=cost)

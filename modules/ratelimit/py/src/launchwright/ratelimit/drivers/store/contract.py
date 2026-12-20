"""The rate store interface. The TS twin is ``drivers/store/contract.mts``."""

from typing import Protocol, runtime_checkable

from launchwright.kernel import Driver
from launchwright.ratelimit.services.algorithm import BucketState, Step, StepResult

RATE_STORE_SPEC_VERSION = "1"
"""The version of the RateStore interface. A breaking change bumps it."""

FIXED_WINDOW = "fixed-window"
"""Capability: the store runs the fixed window algorithm atomically."""

SLIDING_WINDOW = "sliding-window"
"""Capability: the store runs the sliding window algorithm atomically."""

TOKEN_BUCKET = "token-bucket"
"""Capability: the store runs the token bucket algorithm atomically."""

SHARED = "shared"
"""Capability: other processes see the same buckets."""

TRANSACTION = "transaction"
"""Capability: the store runs on the connection of a caller (``in_transaction``)."""


@runtime_checkable
class RateStoreDriver(Driver, Protocol):
    """A rate store. ``take`` runs one step of ``services/algorithm.py`` atomically.

    N parallel takes on one key never pass more than the limit. A refused take changes no count.
    A store raises on an outage; the limiter applies the ``onStoreError`` rule of the policy.
    """

    async def take(self, key: str, step: Step, now: int) -> StepResult:
        """One step on the bucket ``key`` at ``now`` (milliseconds since the epoch)."""
        ...

    async def peek(self, key: str, step: Step, now: int) -> BucketState | None:
        """The state of the bucket without a change. None for a missing bucket."""
        ...

    async def reset(self, key: str) -> None:
        """Remove the bucket."""
        ...

    async def close(self) -> None:
        """Release connections."""
        ...

"""``ctx.effect`` for an outbox listener, keyed by the event id and the listener name.

The move to ``submitted`` checks the lease of the claimed outbox row, as a job effect checks the
job lease. An outbox effect has no job, so its ``job_id`` stays null.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from psycopg import sql

from ..drivers.queue.postgres import Connect, PostgresConfig
from .context import effect_options, run_effect
from .effect_store import PostgresEffectStore
from .effects import (
    Classify,
    EffectOptions,
    EffectQuota,
    Policy,
    QuotaItem,
    default_classify,
)
from .ledger import EffectLedger


def outbox_effect_key(event_id: str, listener: str) -> str:
    """The ledger key of the effects of one listener run on one event."""
    return f"{event_id}:{listener}"


class OutboxEffectStore(PostgresEffectStore):
    """The effect ledger of one claimed outbox row. ``lease_until`` is the lease of the claim."""

    def __init__(
        self,
        config: PostgresConfig,
        connect: Connect | None,
        *,
        outbox: str,
        event_id: str,
        lease_until: datetime,
    ) -> None:
        super().__init__(config, connect)
        self._outbox = outbox
        self._event = event_id
        self._lease = lease_until

    def _q(self, text: str) -> sql.Composed:
        return sql.SQL(text).format(
            e=sql.Identifier(self.config.effects_table),
            t=sql.Identifier(self.config.table),
            o=sql.Identifier(self._outbox),
        )

    def _fence(self, job_id: str, owner: str) -> tuple[str, dict[str, Any]]:
        """One row while the relay still holds the lease of the outbox row."""
        return (
            "SELECT NULL::uuid AS id FROM {o} WHERE id = %(event)s AND lease_until = %(lease)s"
            " AND lease_until > now() AND delivered_at IS NULL AND dead_at IS NULL",
            {"event": self._event, "lease": self._lease},
        )


async def _no_resume(event: str) -> int:
    """No job waits for an outbox effect: a retry of the outbox row reads the settled row."""
    return 0


def outbox_ledger(store: OutboxEffectStore, quota: EffectQuota | None) -> EffectLedger:
    """The ledger of one outbox row, with the quota hook."""
    return EffectLedger(store, _no_resume, quota)


@dataclass(frozen=True)
class OutboxContext:
    """The second argument of an outbox listener that takes two arguments."""

    event_id: str
    listener: str
    ledger: EffectLedger

    @property
    def key(self) -> str:
        """The idempotency key that each ``call`` of this listener run gets."""
        return outbox_effect_key(self.event_id, self.listener)

    async def effect(
        self,
        name: str,
        call: Callable[[str], Any],
        options: EffectOptions | None = None,
        *,
        policy: Policy = "reconcile",
        classify: Classify = default_classify,
        payload: Mapping[str, Any] | None = None,
        quota: Iterable[QuotaItem | Mapping[str, Any]] = (),
    ) -> Any:
        """Run ``call(key)`` at most once for the pair (``name``, ``key``), as ``ctx.effect`` of a
        job does. A confirmed effect returns its saved result with no call. An effect that waits
        for reconcile raises ``WaitFor``, so the relay retries the row with backoff."""
        chosen = effect_options(options, policy, classify, payload, quota)
        holder = (self.event_id, f"outbox:{self.listener}")
        return await run_effect(self.ledger, holder, name, self.key, call, chosen)

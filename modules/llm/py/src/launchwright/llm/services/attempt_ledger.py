"""The ledger row of each attempt of the llm service, with its cost from the price lookup."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from datetime import datetime
from decimal import Decimal

from launchwright.kernel import Clock

from .attempt_types import AttemptPlace, Outcome, RowBase
from .errors import LlmError, error_summary
from .ledger import LedgerRow, LedgerSink
from .prices import Price, cost_of
from .types import Usage

type PriceLookup = Callable[[str, str, datetime], Awaitable[Price | None]]


class AttemptLedger:
    def __init__(
        self,
        ledger: LedgerSink | None,
        prices: PriceLookup | None,
        log: logging.Logger,
        clock: Clock,
    ) -> None:
        self._ledger = ledger
        self._prices = prices
        self._log = log
        self._clock = clock

    async def _cost(self, at: AttemptPlace, started_at: datetime, out: Outcome) -> Decimal | None:
        """The cost of an outcome. A failed price lookup is logged and gives None."""
        if self._prices is None:
            return None
        driver = at.profile.driver
        try:
            return cost_of(await self._prices(driver, at.model, started_at), out.usage)
        except Exception as exc:  # noqa: BLE001 - logged; the row has no cost
            self._log.error(
                "llm price lookup failed; the ledger row has no cost",
                extra={"driver": driver, "model": at.model, "error": error_summary(exc)},
            )
            return None

    async def record(
        self,
        base: RowBase,
        at: AttemptPlace,
        started_at: datetime,
        out: Outcome | None,
        err: LlmError | None,
    ) -> None:
        """Writes the row of one attempt. A failed write is logged; the answer stands."""
        if self._ledger is None:
            return
        cost = None if out is None else await self._cost(at, started_at, out)
        u = out.usage if out is not None else Usage()
        row = LedgerRow(
            started_at=started_at,
            task=base.task,
            modality="chat",
            profile=at.profile.name,
            driver=at.profile.driver,
            model=out.model if out is not None else at.model,
            chain_position=at.position,
            attempt=at.attempt,
            status="error" if err is not None else "ok",
            latency_ms=max(0, round((self._clock.timestamp() - started_at.timestamp()) * 1000)),
            request_chars=base.request_chars,
            response_chars=out.response_chars if out is not None else 0,
            input_tokens=u.input_tokens,
            output_tokens=u.output_tokens,
            cache_read_tokens=u.cache_read_tokens,
            cache_write_tokens=u.cache_write_tokens,
            thinking_tokens=u.thinking_tokens,
            cost_usd=cost,
            prompt_name=base.prompt.name if base.prompt is not None else None,
            prompt_hash=base.prompt.hash if base.prompt is not None else None,
            tenant_id=base.opts.tenant,
            actor=base.opts.actor,
            job_id=base.opts.job_id,
            http_status=err.status if err is not None else None,
            error_kind=err.kind if err is not None else None,
            error=error_summary(err) if err is not None else None,
            stop_reason=out.stop_reason if out is not None else None,
        )
        try:
            await self._ledger.record(row)
        except Exception as exc:  # noqa: BLE001 - the answer stands; a lost row is logged
            self._log.error(
                "llm ledger write failed",
                extra={
                    "task": row.task,
                    "profile": row.profile,
                    "status": row.status,
                    "error": error_summary(exc),
                },
            )

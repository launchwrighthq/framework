"""One ``llm_calls`` row per ``stt``, ``tts`` and ``image`` call, through the llm ledger.

The rows go to the table of the chat calls, so the console shows every call and its cost. The
llm module is the ``ledger`` extra: only the provider imports this file, and only when the
ledger is on. The drivers are sync and the ledger is async, so each write runs its own event
loop in a short-lived thread. A media call takes seconds, so the thread costs little.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal

from launchwright.kernel import Clock, LaunchwrightError, SystemClock
from launchwright.llm import LedgerRow, LedgerSink, Price, Usage, cost_of, error_summary

from .usage import MediaCall, MediaUse

#: The price of a driver and a model at a time, as ``PostgresPrices.price_for`` gives it.
PriceLookup = Callable[[str, str, datetime], Awaitable[Price | None]]


class MediaLedger:
    """Writes the row of each call. A lost row is logged; the result of the call stands."""

    def __init__(
        self,
        sink: LedgerSink,
        prices: PriceLookup | None = None,
        *,
        clock: Clock | None = None,
        log: logging.Logger | None = None,
    ) -> None:
        self.sink = sink
        self.prices = prices
        self.clock: Clock = clock or SystemClock()
        self.log = log or logging.getLogger("launchwright.ai_media")

    def run[T](self, call: MediaCall, work: Callable[[], T], use: Callable[[T], MediaUse]) -> T:
        """Run ``work`` and write its row, with the error when it raises."""
        started = self.clock.now()
        try:
            result = work()
        except Exception as err:
            self._write(call, started, None, err)
            raise
        self._write(call, started, use(result), None)
        return result

    def _write(
        self, call: MediaCall, started: datetime, use: MediaUse | None, err: Exception | None
    ) -> None:
        try:
            with ThreadPoolExecutor(max_workers=1) as pool:
                pool.submit(lambda: asyncio.run(self._record(call, started, use, err))).result()
        except Exception as exc:  # noqa: BLE001 - the result stands; a lost row is logged
            self.log.error(
                "ai-media ledger write failed",
                extra={"task": _task(call), "driver": call.driver, "error": error_summary(exc)},
            )

    async def _record(
        self, call: MediaCall, started: datetime, use: MediaUse | None, err: Exception | None
    ) -> None:
        cost: Decimal | None = None
        if use is not None and self.prices is not None:
            price = await self.prices(call.driver, call.model, started)
            cost = cost_of(price, Usage(), use.images, use.chars, use.audio_ms or 0)
        status = err.context.get("status") if isinstance(err, LaunchwrightError) else None
        await self.sink.record(
            LedgerRow(
                started_at=started,
                task=_task(call),
                modality=call.kind,
                profile=call.role,
                driver=call.driver,
                model=call.model,
                chain_position=0,
                attempt=1,
                status="error" if err is not None else "ok",
                latency_ms=max(0, round((self.clock.timestamp() - started.timestamp()) * 1000)),
                images=use.images if use is not None else 0,
                request_chars=call.request_chars,
                response_chars=use.response_chars if use is not None else 0,
                audio_ms=use.audio_ms if use is not None else None,
                cost_usd=cost,
                http_status=status if isinstance(status, int) else None,
                error_kind=_error_kind(err),
                error=error_summary(err) if err is not None else None,
            )
        )


def _task(call: MediaCall) -> str:
    return f"ai-media.{call.kind}.{call.role}"


def _error_kind(err: Exception | None) -> str | None:
    if err is None:
        return None
    return err.code if isinstance(err, LaunchwrightError) else type(err).__name__

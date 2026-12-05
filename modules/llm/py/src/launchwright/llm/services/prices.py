"""The price table ``llm_prices``: read for the cost of each ledger row. The same rules as TS."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from launchwright.kernel import Clock, SystemClock, libpq_url
from psycopg import sql
from psycopg.rows import dict_row

from .connection import Connect, open_connection
from .ledger import table_name
from .types import Usage

_RATES = (
    "input_usd_per_mtok",
    "output_usd_per_mtok",
    "cache_read_usd_per_mtok",
    "cache_write_usd_per_mtok",
    "usd_per_image",
    "usd_per_kchars",
    "usd_per_minute",
)


@dataclass
class Price:
    """One rate in USD. An absent rate does not bill."""

    driver: str
    model: str
    effective_from: datetime
    input_usd_per_mtok: Decimal | None = None
    output_usd_per_mtok: Decimal | None = None
    cache_read_usd_per_mtok: Decimal | None = None
    cache_write_usd_per_mtok: Decimal | None = None
    usd_per_image: Decimal | None = None
    usd_per_kchars: Decimal | None = None
    usd_per_minute: Decimal | None = None
    source: str = ""


def cost_of(
    price: Price | None, usage: Usage, images: int = 0, chars: int = 0, audio_ms: int = 0
) -> Decimal | None:
    """The cost of a call in USD, to 9 decimals; None without a price or a rate for what it used."""
    if price is None:
        return None
    total = Decimal(0)
    billed = False

    def add(amount: int | None, rate: Decimal | None, per: int) -> None:
        nonlocal total, billed
        if not amount or rate is None:
            return
        total += Decimal(amount) * Decimal(rate) / per
        billed = True

    inp = price.input_usd_per_mtok
    add(usage.input_tokens, inp, 1_000_000)
    add(usage.output_tokens, price.output_usd_per_mtok, 1_000_000)
    add(
        usage.cache_read_tokens,
        price.cache_read_usd_per_mtok if price.cache_read_usd_per_mtok is not None else inp,
        1_000_000,
    )
    add(
        usage.cache_write_tokens,
        price.cache_write_usd_per_mtok if price.cache_write_usd_per_mtok is not None else inp,
        1_000_000,
    )
    add(images, price.usd_per_image, 1)
    add(chars, price.usd_per_kchars, 1_000)
    add(audio_ms, price.usd_per_minute, 60_000)
    return total.quantize(Decimal("0.000000001")) if billed else None


class PostgresPrices:
    """Reads ``llm_prices`` with psycopg. Rows stay in memory for ``cache_ms``. ``url`` takes the
    libpq form or the SQLAlchemy form ``postgresql+psycopg://``. Pass ``connect`` (for example a
    pool) to reuse connections."""

    def __init__(
        self,
        url: str,
        table: str = "llm_prices",
        cache_ms: int = 60_000,
        clock: Clock | None = None,
        *,
        connect: Connect | None = None,
    ) -> None:
        self._connect = connect
        self.url = libpq_url(url)
        self.table = table_name(table, "llm.prices")
        self.cache_ms = cache_ms
        self.clock: Clock = clock or SystemClock()
        self._cache: dict[tuple[str, str], tuple[float, list[Price]]] = {}

    async def price_for(self, driver: str, model: str, at: datetime) -> Price | None:
        """The newest row of the model at or before ``at``, else the newest ``*`` row."""
        key = (driver, model)
        hit = self._cache.get(key)
        now = self.clock.timestamp()
        if hit is None or (now - hit[0]) * 1000 >= self.cache_ms:
            query = sql.SQL(
                "SELECT driver, model, effective_from, {rates}, source FROM {t}"
                " WHERE driver = %s AND model IN (%s, '*') ORDER BY effective_from DESC"
            ).format(
                rates=sql.SQL(", ").join(sql.Identifier(r) for r in _RATES),
                t=sql.Identifier(self.table),
            )
            async with (
                await open_connection(self._connect, self.url) as conn,
                conn.cursor(row_factory=dict_row) as cur,
            ):
                rows = await (await cur.execute(query, (driver, model))).fetchall()
            hit = (now, [Price(**r) for r in rows])
            self._cache[key] = hit
        due = [p for p in hit[1] if p.effective_from <= at]
        return next((p for p in due if p.model == model), None) or next(
            (p for p in due if p.model == "*"), None
        )

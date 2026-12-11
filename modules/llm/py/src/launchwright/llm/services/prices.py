"""The prices of a ledger row: the table ``llm_prices``, the config rates and the known rates.
The same rules as TS ``services/prices.mts``."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal

from launchwright.kernel import Clock, SystemClock, libpq_url
from psycopg import sql
from psycopg.rows import dict_row

from ..settings import RateSettings, TokenRateSettings
from .connection import Connect, open_connection
from .ledger import table_name
from .model_data import match_model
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


@dataclass(frozen=True)
class PriceTier:
    """The token rates of a call whose prompt has more than ``above_prompt_tokens`` tokens."""

    above_prompt_tokens: int
    input_usd_per_mtok: Decimal | None = None
    output_usd_per_mtok: Decimal | None = None
    cache_read_usd_per_mtok: Decimal | None = None
    cache_write_usd_per_mtok: Decimal | None = None
    cache_write_1h_usd_per_mtok: Decimal | None = None


@dataclass
class Price:
    """One rate in USD. An absent rate does not bill. ``cache_write_usd_per_mtok`` is the 5-minute
    cache write; an absent ``cache_write_1h_usd_per_mtok`` bills at it."""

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
    cache_write_1h_usd_per_mtok: Decimal | None = None
    tiers: tuple[PriceTier, ...] = ()


type PriceLookup = Callable[[str, str, datetime], Awaitable[Price | None]]


def _tier(price: Price, usage: Usage) -> PriceTier | None:
    """The tier that the prompt passes: input, cache-read and cache-write tokens together."""
    prompt = sum(
        n or 0 for n in (usage.input_tokens, usage.cache_read_tokens, usage.cache_write_tokens)
    )
    passed = [t for t in price.tiers if prompt > t.above_prompt_tokens]
    return max(passed, key=lambda t: t.above_prompt_tokens) if passed else None


def cost_of(
    price: Price | None, usage: Usage, images: int = 0, chars: int = 0, audio_ms: int = 0
) -> Decimal | None:
    """The cost of a call in USD, to 9 decimals; None without a price or a rate for what it used.
    A prompt above a tier of the price bills every token at that tier."""
    if price is None:
        return None
    tier = _tier(price, usage)
    rates: Price | PriceTier = price if tier is None else tier
    total = Decimal(0)
    billed = False

    def add(amount: int | None, rate: Decimal | None, per: int) -> None:
        nonlocal total, billed
        if not amount or rate is None:
            return
        total += Decimal(amount) * Decimal(rate) / per
        billed = True

    inp = rates.input_usd_per_mtok
    write_5m = _or(rates.cache_write_usd_per_mtok, inp)
    write_1h = usage.cache_write_1h_tokens or 0
    add(usage.input_tokens, inp, 1_000_000)
    add(usage.output_tokens, rates.output_usd_per_mtok, 1_000_000)
    add(usage.cache_read_tokens, _or(rates.cache_read_usd_per_mtok, inp), 1_000_000)
    add(max(0, (usage.cache_write_tokens or 0) - write_1h), write_5m, 1_000_000)
    add(write_1h, _or(rates.cache_write_1h_usd_per_mtok, write_5m), 1_000_000)
    add(images, price.usd_per_image, 1)
    add(chars, price.usd_per_kchars, 1_000)
    add(audio_ms, price.usd_per_minute, 60_000)
    return total.quantize(Decimal("0.000000001")) if billed else None


def _or(rate: Decimal | None, fallback: Decimal | None) -> Decimal | None:
    return rate if rate is not None else fallback


_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def _usd(value: float | None) -> Decimal | None:
    """A rate as a Decimal of its shortest text, so 0.125 stays exact."""
    return None if value is None else Decimal(str(value))


def _token_rates(r: TokenRateSettings) -> dict[str, Decimal | None]:
    return {
        "input_usd_per_mtok": _usd(r.input_per_m_tok),
        "output_usd_per_mtok": _usd(r.output_per_m_tok),
        "cache_read_usd_per_mtok": _usd(r.cache_read_per_m_tok),
        "cache_write_usd_per_mtok": _usd(r.cache_write_per_m_tok),
        "cache_write_1h_usd_per_mtok": _usd(r.cache_write_1h_per_m_tok),
    }


def static_prices(rates: Sequence[RateSettings], source: str = "config") -> PriceLookup:
    """A price lookup over a fixed list of rates, such as ``prices.rates``. A model id takes the
    rate of the exact id, then of the longest listed id that it contains, then the star of the
    driver. ``source`` names the list in each price."""

    async def price_for(driver: str, model: str, at: datetime) -> Price | None:
        r = match_model([x for x in rates if x.driver == driver], model, lambda x: x.model)
        if r is None:
            return None
        tiers = tuple(PriceTier(t.above_prompt_tokens, **_token_rates(t)) for t in r.tiers or [])
        return Price(driver, r.model, _EPOCH, source=source, tiers=tiers, **_token_rates(r))

    return price_for


def first_price(*lookups: PriceLookup | None) -> PriceLookup:
    """A lookup that asks each lookup in order and gives the first price."""

    async def price_for(driver: str, model: str, at: datetime) -> Price | None:
        for lookup in lookups:
            if lookup is not None and (price := await lookup(driver, model, at)) is not None:
                return price
        return None

    return price_for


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

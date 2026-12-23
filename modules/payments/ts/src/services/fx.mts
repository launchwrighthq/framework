// Dated exchange rates against USD. `refresh` and `backfill` store the rates of the fx sources;
// `rateOn` and `convert` read the stored rate of a day, or of the nearest earlier day that has
// one. A currency without a stored rate on or before the day is refused, never taken as 1:1.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { FX_DAY, type FxQuote, type FxQuoted, type FxSource, fxDay, positiveDecimal } from '../drivers/fx/contract.mts';
import { fxRates } from '../schema.mts';
import { crossMinorAt, crossRate, type RatedCurrency, usdMinorAt, usdPerUnit } from './fx-convert.mts';
import { FX_BASE, FX_CURRENCIES, fxCurrency } from './fx-currencies.mts';
import { pricedOf } from './fx-http.mts';
import type { FxSourceManager } from './fx-sources.mts';
import { currencyDecimals } from './money.mts';

/** A stored rate, as `rateOn` gives it. */
export interface FxRate {
  currency: string;
  /** The day of the stored rate: the asked day, or the nearest earlier day that has a rate. */
  day: string;
  /** The rate as its source quoted it, every digit kept. */
  value: string;
  quoted: FxQuoted;
  /** USD for one unit of `currency`, for display only. */
  usdPerUnit: number;
  /** The fx source of the rate, `identity` for USD, `fixed` for a rate of `payments.fx.fixed`. */
  source: string;
}

export interface FxConversion {
  /** The amount in USD cents, rounded once, half away from zero. */
  usdMinor: number;
  /** The rate used. `rate.day` is the day of that rate. */
  rate: FxRate;
}

/** An amount in another currency, with the rate that gave it. */
export interface FxExchange {
  /** Minor units of the target currency, rounded once, half away from zero. */
  minor: number;
  /** Units of the target currency for one unit of the source currency, a decimal. `1` in one currency. */
  rate: string;
  /** The day of the rate: the older one when both currencies have a stored rate. */
  day: string;
  /** The sources of the rate: `identity`, `fixed`, an fx source, or two of them joined by `+`. */
  source: string;
}

/** What one `refresh` or `backfill` wrote. */
export interface FxFillSummary {
  written: number;
  /** Each source that was asked: the codes asked, the rows written, and the error code of a failed call. */
  sources: Array<{ source: string; asked: number; written: number; error?: string }>;
  /** The codes that no source priced. */
  missing: string[];
}

export interface FxDeps {
  db: Db;
  sources: FxSourceManager;
  clock?: Clock;
  log?: Logger;
}

export interface FxServiceConfig {
  /** The codes that `refresh` asks for. Default: every code of `FX_CURRENCIES` but USD. */
  currencies?: readonly string[];
  /** USD for one unit of a currency outside `FX_CURRENCIES`, as a decimal, by code. */
  fixed?: Readonly<Record<string, string>>;
}

/** Rows per insert: 6 columns each, far under the 65535 parameters of one Postgres statement. */
const WRITE_CHUNK = 2000;
const IDENTITY = 'identity';
/** The source name of a rate of `payments.fx.fixed`. */
export const FX_FIXED_SOURCE = 'fixed';

export class FxService {
  private readonly clock: Clock;
  private readonly currencies: readonly string[];
  private readonly fixed: ReadonlyMap<string, string>;

  constructor(
    private readonly deps: FxDeps,
    cfg: FxServiceConfig = {},
  ) {
    this.clock = deps.clock ?? systemClock;
    this.currencies = cfg.currencies ?? FX_CURRENCIES.map((c) => c.code).filter((c) => c !== FX_BASE);
    this.fixed = new Map(Object.entries(cfg.fixed ?? {}));
  }

  /** The code and the minor digits of a currency with a fixed rate or of the fx list. Throws `payments.fx.currency`. */
  private currencyOf(currency: string): { code: string; digits: number } {
    const code = currency.toUpperCase();
    return this.fixed.has(code) ? { code, digits: currencyDecimals(code) } : fxCurrency(currency);
  }

  /**
   * The USD rate of `currency` on `day`, else on the nearest earlier day that has one. USD gives
   * the rate 1, and a currency of `payments.fx.fixed` its fixed rate on every day. Throws
   * `payments.fx.currency` for a code outside both lists, `payments.fx.day` for a day that is not
   * `YYYY-MM-DD`, and `payments.fx.no_rate` when no rate exists on or before `day`.
   */
  async rateOn(currency: string, day: string, opts: { tx?: Db } = {}): Promise<FxRate> {
    const { code } = this.currencyOf(currency);
    checkDay(day);
    const fixed = this.fixed.get(code);
    if (fixed !== undefined) return { currency: code, day, value: fixed, quoted: 'usd_per_unit', usdPerUnit: usdPerUnit(fixed, 'usd_per_unit'), source: FX_FIXED_SOURCE };
    if (code === FX_BASE) return { currency: code, day, value: '1', quoted: 'per_usd', usdPerUnit: 1, source: IDENTITY };
    const [row] = await (opts.tx ?? this.deps.db)
      .select()
      .from(fxRates)
      .where(and(eq(fxRates.currency, code), lte(fxRates.day, day)))
      .orderBy(desc(fxRates.day))
      .limit(1);
    if (!row) {
      throw new LaunchwrightError('payments.fx.no_rate', `No USD rate of ${code} on or before ${day}. Run FxService.backfill for that day, or set payments.fx.sources.`, {
        context: { currency: code, day },
      });
    }
    const quoted = row.quoted as FxQuoted;
    return { currency: code, day: row.day, value: row.value, quoted, usdPerUnit: usdPerUnit(row.value, quoted), source: row.source };
  }

  /**
   * `amountMinor` minor units of `currency` (`FX_CURRENCIES` digits) in USD cents at the rate of
   * `day` (`rateOn`). Throws as `rateOn` does, and `payments.fx.amount` for an amount that is not a
   * safe integer or a result past `Number.MAX_SAFE_INTEGER`.
   */
  async convert(amountMinor: bigint | number, currency: string, day: string, opts: { tx?: Db } = {}): Promise<FxConversion> {
    const minor = minorOf(amountMinor, currency, day);
    const rate = await this.rateOn(currency, day, opts);
    const usd = rate.source === IDENTITY ? minor : usdMinorAt(minor, this.currencyOf(currency).digits, rate.value, rate.quoted);
    return { usdMinor: safeMinor(usd, FX_BASE, { currency: rate.currency, day }), rate };
  }

  /**
   * `amountMinor` minor units of `from` in minor units of `to` at the rates of `day` (`rateOn`).
   * One currency on both sides needs no rate, so it also works for a code outside the fx list.
   * Throws as `convert` does.
   */
  async exchange(amountMinor: bigint | number, from: string, to: string, day: string, opts: { tx?: Db } = {}): Promise<FxExchange> {
    const minor = minorOf(amountMinor, from, day);
    checkDay(day);
    if (from.toUpperCase() === to.toUpperCase()) return { minor: safeMinor(minor, to, { currency: from, day }), rate: '1', day, source: IDENTITY };
    const a = await this.rateOn(from, day, opts);
    const b = await this.rateOn(to, day, opts);
    const rated = (r: FxRate): RatedCurrency => ({ digits: this.currencyOf(r.currency).digits, value: r.value, quoted: r.quoted });
    const sources = [a.source, b.source].filter((s) => s !== IDENTITY);
    return {
      minor: safeMinor(crossMinorAt(minor, rated(a), rated(b)), b.currency, { currency: a.currency, day }),
      rate: crossRate(rated(a), rated(b)),
      day: a.day < b.day ? a.day : b.day,
      source: [...new Set(sources)].join('+'),
    };
  }

  /** Stores the newest rate of each configured code from the sources. Job `payments.fx.refresh` calls it. */
  async refresh(): Promise<FxFillSummary> {
    const today = fxDay(this.clock.date());
    return this.fill('latest', this.currencies, { from: '0000-01-01', to: today }, (source, asked) => source.latest(asked));
  }

  /**
   * Stores the rates of `currencies` on each day from `from` to `to`, both included, from the
   * sources with the `history` capability. Safe to run twice: a row of the same day is replaced.
   */
  async backfill(currencies: readonly string[], from: string, to: string): Promise<FxFillSummary> {
    checkDay(from);
    checkDay(to);
    if (from > to) throw new LaunchwrightError('payments.fx.day', `The range ${from} to ${to} ends before it starts.`, { context: { from, to } });
    const codes = currencies.map((c) => fxCurrency(c).code).filter((c) => c !== FX_BASE);
    return this.fill('history', codes, { from, to }, (source, asked) => source.history(asked, from, to), (source) => source.supports('history'));
  }

  /**
   * `backfill` of the days from `from` to `to` that have no stored rate. It asks only for the codes
   * with such a day, over the span from their first to their last such day, and asks nothing when
   * every day has a rate. A day that no source prices stays without a rate, so `rateOn` takes the
   * nearest earlier day.
   */
  async backfillGaps(currencies: readonly string[], from: string, to: string): Promise<FxFillSummary> {
    checkDay(from);
    checkDay(to);
    if (from > to) throw new LaunchwrightError('payments.fx.day', `The range ${from} to ${to} ends before it starts.`, { context: { from, to } });
    const codes = [...new Set(currencies.map((c) => fxCurrency(c).code).filter((c) => c !== FX_BASE))];
    if (codes.length === 0) return { written: 0, sources: [], missing: [] };
    const rows = await this.deps.db
      .select({ currency: fxRates.currency, day: fxRates.day })
      .from(fxRates)
      .where(and(inArray(fxRates.currency, codes), gte(fxRates.day, from), lte(fxRates.day, to)));
    const stored = new Set(rows.map((r) => `${r.currency}:${r.day}`));
    const gaps = daysOf(from, to).flatMap((day) => codes.filter((code) => !stored.has(`${code}:${day}`)).map((code) => ({ code, day })));
    if (gaps.length === 0) return { written: 0, sources: [], missing: [] };
    const days = gaps.map((g) => g.day).sort();
    return this.backfill([...new Set(gaps.map((g) => g.code))], days[0] as string, days.at(-1) as string);
  }

  private async fill(
    op: 'latest' | 'history',
    wanted: readonly string[],
    range: { from: string; to: string },
    call: (source: FxSource, asked: string[]) => Promise<FxQuote[]>,
    usable: (source: FxSource) => boolean = () => true,
  ): Promise<FxFillSummary> {
    const remaining = new Set(wanted);
    const summary: FxFillSummary = { written: 0, sources: [], missing: [] };
    for (const { name, source } of this.deps.sources.sources()) {
      const asked = pricedOf(source.currencies, [...remaining]);
      if (asked.length === 0 || !usable(source)) continue;
      try {
        const quotes = usableQuotes(await call(source, asked), asked, range);
        await this.write(name, quotes);
        for (const q of quotes) remaining.delete(q.currency);
        summary.written += quotes.length;
        summary.sources.push({ source: name, asked: asked.length, written: quotes.length });
      } catch (error) {
        const code = error instanceof LaunchwrightError ? error.code : 'unknown';
        this.deps.log?.warn('payments.fx.source.failed', { op, source: name, code, error: messageOf(error) });
        summary.sources.push({ source: name, asked: asked.length, written: 0, error: code });
      }
    }
    summary.missing = [...remaining];
    if (summary.missing.length > 0) this.deps.log?.warn('payments.fx.missing', { op, currencies: summary.missing });
    return summary;
  }

  private async write(source: string, quotes: FxQuote[]): Promise<void> {
    const fetchedAt = this.clock.date();
    const rows = quotes.map((q) => ({ currency: q.currency, day: q.day, value: q.value, quoted: q.quoted, source, fetchedAt }));
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      await this.deps.db
        .insert(fxRates)
        .values(rows.slice(i, i + WRITE_CHUNK))
        .onConflictDoUpdate({
          target: [fxRates.currency, fxRates.day],
          set: { value: sql`excluded.value`, quoted: sql`excluded.quoted`, source: sql`excluded.source`, fetchedAt: sql`excluded.fetched_at` },
        });
    }
  }
}

/** The amount as a bigint. Throws `payments.fx.amount` for a number that is not a safe integer. */
function minorOf(amount: bigint | number, currency: string, day: string): bigint {
  if (typeof amount === 'number' && !Number.isSafeInteger(amount)) {
    throw new LaunchwrightError('payments.fx.amount', `Amount ${amount} is not a safe integer of minor units.`, { context: { currency, day } });
  }
  return BigInt(amount);
}

/** A converted amount as a number. Throws `payments.fx.amount` for a result past the safe integers. */
function safeMinor(minor: bigint, to: string, context: { currency: string; day: string }): number {
  if (minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new LaunchwrightError('payments.fx.amount', `The ${context.currency} amount is past the largest safe ${to} amount.`, { context });
  }
  return Number(minor);
}

/** The quotes of asked codes inside `range` with a positive value, one per code and day (the last wins). */
function usableQuotes(quotes: FxQuote[], asked: readonly string[], range: { from: string; to: string }): FxQuote[] {
  const byKey = new Map<string, FxQuote>();
  for (const q of quotes) {
    if (asked.includes(q.currency) && FX_DAY.test(q.day) && q.day >= range.from && q.day <= range.to && positiveDecimal(q.value)) byKey.set(`${q.currency}:${q.day}`, q);
  }
  return [...byKey.values()];
}

/** Every UTC day from `from` through `to`, both included. */
function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(fxDay(new Date(t)));
  return out;
}

/** Throws `payments.fx.day` unless `day` is a real calendar day, `YYYY-MM-DD`. */
function checkDay(day: string): void {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!FX_DAY.test(day) || Number.isNaN(ms) || fxDay(new Date(ms)) !== day) {
    throw new LaunchwrightError('payments.fx.day', `Day "${day}" is not a UTC day (YYYY-MM-DD).`, { context: { day } });
  }
}

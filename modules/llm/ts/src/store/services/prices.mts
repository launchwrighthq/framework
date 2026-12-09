// The price table `llm_prices`: read for the cost of each ledger row, edited with `lw llm prices`.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import { type Price, PRICE_KEYS } from '../../services/prices.mts';
import { priceSet } from '../events.mts';
import { llmPrices } from '../schema.mts';

type PriceRow = typeof llmPrices.$inferSelect;

function fromRow(r: PriceRow): Price {
  const out: Price = { driver: r.driver, model: r.model, effectiveFrom: r.effectiveFrom, source: r.source };
  for (const k of PRICE_KEYS) out[k] = r[k] === null ? null : Number(r[k]);
  return out;
}

/** Reads and writes `llm_prices`. Reads stay in memory for `cacheMs`. */
export class PriceBook {
  private cache = new Map<string, { at: number; rows: Price[] }>();

  constructor(
    private readonly db: Db,
    /** `events`: the bus that gets the events of `../events.mts` after each change. */
    private readonly opts: { cacheMs?: number; now?: () => number; events?: Pick<EventBus, 'emit'> } = {},
  ) {}

  private now(): number {
    return this.opts.now?.() ?? systemClock.now();
  }

  /** Every row of a driver, for the model and `*`, newest first. */
  private async rowsOf(driver: string, model: string): Promise<Price[]> {
    const key = `${driver}\u0000${model}`;
    const hit = this.cache.get(key);
    const ttl = this.opts.cacheMs ?? 60_000;
    if (hit && this.now() - hit.at < ttl) return hit.rows;
    const rows = (
      await this.db
        .select()
        .from(llmPrices)
        .where(and(eq(llmPrices.driver, driver), inArray(llmPrices.model, [model, '*'])))
        .orderBy(desc(llmPrices.effectiveFrom))
    ).map(fromRow);
    this.cache.set(key, { at: this.now(), rows });
    return rows;
  }

  /** The rate of a call at `at`: the newest row of the model at or before `at`, else the newest `*` row. */
  async priceFor(driver: string, model: string, at: Date = new Date(this.now())): Promise<Price | undefined> {
    const rows = await this.rowsOf(driver, model);
    const due = rows.filter((r) => r.effectiveFrom.getTime() <= at.getTime());
    return due.find((r) => r.model === model) ?? due.find((r) => r.model === '*');
  }

  /** Adds a rate. A rate of the same driver, model and `effectiveFrom` is replaced. With `opts.tx`, the row joins the caller's transaction. */
  async set(price: Omit<Price, 'effectiveFrom'> & { effectiveFrom?: Date | undefined }, opts: WriteOptions = {}): Promise<Price> {
    if (!price.driver || !price.model) throw new LaunchwrightError('llm.price.invalid', 'A price needs a driver and a model.');
    const values: Record<string, unknown> = { driver: price.driver, model: price.model, effectiveFrom: price.effectiveFrom ?? new Date(this.now()), source: price.source ?? '' };
    for (const k of PRICE_KEYS) {
      const v = price[k];
      if (v !== undefined && v !== null && (!Number.isFinite(v) || v < 0)) {
        throw new LaunchwrightError('llm.price.invalid', `Price ${k} must be a number of 0 or more.`, { context: { key: k } });
      }
      values[k] = v === undefined || v === null ? null : v.toFixed(6);
    }
    const [row] = await (opts.tx ?? this.db)
      .insert(llmPrices)
      .values(values as typeof llmPrices.$inferInsert)
      .onConflictDoUpdate({ target: [llmPrices.driver, llmPrices.model, llmPrices.effectiveFrom], set: Object.fromEntries(Object.entries(values).filter(([k]) => !['driver', 'model', 'effectiveFrom'].includes(k))) })
      .returning();
    this.cache.clear();
    const stored = fromRow(row as PriceRow);
    await this.opts.events?.emit(priceSet, { driver: stored.driver, model: stored.model, effectiveFrom: stored.effectiveFrom.toISOString() }, { tx: opts.tx });
    return stored;
  }

  /** Every rate, by driver, model and date. `at`: only the rates in force at that time. */
  async list(opts: { at?: Date } = {}): Promise<Price[]> {
    const rows = (
      await this.db
        .select()
        .from(llmPrices)
        .where(opts.at ? lte(llmPrices.effectiveFrom, opts.at) : undefined)
        .orderBy(asc(llmPrices.driver), asc(llmPrices.model), desc(llmPrices.effectiveFrom))
    ).map(fromRow);
    if (!opts.at) return rows;
    const seen = new Set<string>();
    return rows.filter((r) => {
      const k = `${r.driver}\u0000${r.model}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

// Binance: the daily close of the `<CODE>USDT` pair from the public klines endpoint, with no key.
// USDT counts as USD. Today's close is the price now. A pair that Binance no longer trades (TON
// since mid 2026) answers no rows, so its code is left out and the next source takes it.
import { BaseDriver, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { FX_CRYPTO_CODES } from '../../services/fx-currencies.mts';
import { eachCode, fxGet, pricedOf } from '../../services/fx-http.mts';
import type { DriverDeps, FetchFn } from '../../services/provider-http.mts';
import { FX_SPEC_VERSION, fetchError, type FxQuote, type FxSource, fxDay, positiveDecimal } from './contract.mts';

const DAY_MS = 86_400_000;
/** The most rows that one klines call answers. */
const KLINES_LIMIT = 1000;

export const binanceFxConfig = z.strictObject({
  apiUrl: z.url().default('https://api.binance.com/api/v3'),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type BinanceFxConfig = z.infer<typeof binanceFxConfig>;

export class BinanceFxSource extends BaseDriver implements FxSource {
  readonly currencies: ReadonlySet<string> = new Set(FX_CRYPTO_CODES);
  private readonly cfg: BinanceFxConfig;
  private readonly fetchFn: FetchFn;
  private readonly clock: Clock;

  constructor(cfg: Record<string, unknown> = {}, deps: DriverDeps = {}) {
    super('binance', FX_SPEC_VERSION, ['history']);
    this.cfg = binanceFxConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    this.clock = deps.clock ?? systemClock;
  }

  async latest(currencies: readonly string[]): Promise<FxQuote[]> {
    const today = fxDay(this.clock.date());
    return this.days('latest', currencies, today, today);
  }

  async history(currencies: readonly string[], from: string, to: string): Promise<FxQuote[]> {
    return this.days('history', currencies, from, to);
  }

  private days(operation: string, currencies: readonly string[], from: string, to: string): Promise<FxQuote[]> {
    const start = Date.parse(`${from}T00:00:00Z`);
    const end = Date.parse(`${to}T00:00:00Z`) + DAY_MS - 1;
    return eachCode(pricedOf(this.currencies, currencies), async (currency) => {
      const url = `${this.cfg.apiUrl}/klines?symbol=${currency}USDT&interval=1d&startTime=${start}&endTime=${end}&limit=${KLINES_LIMIT}`;
      const rows = await fxGet(this.fetchFn, { driver: 'binance', operation, url, timeoutMs: this.cfg.timeoutMs });
      if (!Array.isArray(rows)) throw fetchError('binance', operation, undefined, 'the answer is not a list of klines');
      return rows.flatMap((row: unknown): FxQuote[] => {
        if (!Array.isArray(row) || typeof row[0] !== 'number' || typeof row[4] !== 'string') return [];
        const day = fxDay(new Date(row[0]));
        const value = row[4];
        return day >= from && day <= to && positiveDecimal(value) ? [{ currency, day, value, quoted: 'usd_per_unit' }] : [];
      });
    });
  }
}

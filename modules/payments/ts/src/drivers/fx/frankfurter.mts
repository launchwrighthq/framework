// Frankfurter: the daily reference rates of the European Central Bank, with no key. It publishes
// on working days only, about 30 currencies, and answers 404 for a symbol it does not know.
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { FX_BASE } from '../../services/fx-currencies.mts';
import { fxGet, pricedOf } from '../../services/fx-http.mts';
import type { DriverDeps, FetchFn } from '../../services/provider-http.mts';
import { FX_DAY, FX_SPEC_VERSION, fetchError, type FxQuote, type FxSource, perUsdQuotes } from './contract.mts';

/** The codes of the fx list that the ECB publishes. */
export const FRANKFURTER_CURRENCIES: readonly string[] = (
  'EUR GBP INR TRY BRL MXN IDR PHP THB MYR SGD JPY CNY HKD KRW AUD NZD CAD CHF SEK NOK DKK PLN CZK HUF RON ILS ZAR'
).split(' ');

export const frankfurterFxConfig = z.strictObject({
  apiUrl: z.url().default('https://api.frankfurter.dev/v1'),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type FrankfurterFxConfig = z.infer<typeof frankfurterFxConfig>;

type Json = Record<string, unknown>;

export class FrankfurterFxSource extends BaseDriver implements FxSource {
  readonly currencies: ReadonlySet<string> = new Set(FRANKFURTER_CURRENCIES);
  private readonly cfg: FrankfurterFxConfig;
  private readonly fetchFn: FetchFn;

  constructor(cfg: Record<string, unknown> = {}, deps: DriverDeps = {}) {
    super('frankfurter', FX_SPEC_VERSION, ['history']);
    this.cfg = frankfurterFxConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
  }

  async latest(currencies: readonly string[]): Promise<FxQuote[]> {
    const asked = pricedOf(this.currencies, currencies);
    if (asked.length === 0) return [];
    const body = await this.get('latest', `${this.cfg.apiUrl}/latest?base=${FX_BASE}&symbols=${asked.join(',')}`);
    if (typeof body.date !== 'string' || !FX_DAY.test(body.date)) throw fetchError('frankfurter', 'latest', undefined, 'the answer has no date');
    return perUsdQuotes(body.date, body.rates, asked);
  }

  async history(currencies: readonly string[], from: string, to: string): Promise<FxQuote[]> {
    const asked = pricedOf(this.currencies, currencies);
    if (asked.length === 0) return [];
    const body = await this.get('history', `${this.cfg.apiUrl}/${from}..${to}?base=${FX_BASE}&symbols=${asked.join(',')}`);
    if (typeof body.rates !== 'object' || body.rates === null) throw fetchError('frankfurter', 'history', undefined, 'the answer has no rates');
    return Object.entries(body.rates as Json)
      .filter(([day]) => FX_DAY.test(day) && day >= from && day <= to)
      .flatMap(([day, rates]) => perUsdQuotes(day, rates, asked));
  }

  private async get(operation: string, url: string): Promise<Json> {
    const body = await fxGet(this.fetchFn, { driver: 'frankfurter', operation, url, timeoutMs: this.cfg.timeoutMs });
    if (typeof body !== 'object' || body === null) throw fetchError('frankfurter', operation, undefined, 'the answer is not an object');
    return body as Json;
  }
}

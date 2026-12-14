// CoinGecko: the USD price of the five coins of the fx list. Keyless, or with a demo key in
// `x-cg-demo-api-key`. A range under 90 days answers hourly points and a longer one a point at
// 00:00 of each day; the last point of a UTC day is its rate. The keyless and demo plans refuse a
// range that starts more than 365 days back, so a past day before that is left out.
import { BaseDriver, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { fxGet, eachCode, pricedOf } from '../../services/fx-http.mts';
import type { DriverDeps, FetchFn } from '../../services/provider-http.mts';
import { FX_SPEC_VERSION, fetchError, type FxQuote, type FxSource, fxDay, positiveDecimal } from './contract.mts';

/** The CoinGecko coin id of each code. */
export const COINGECKO_IDS: Readonly<Record<string, string>> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  TON: 'the-open-network',
  SOL: 'solana',
  LTC: 'litecoin',
};

/** The oldest day that a keyless or demo range may start at, in days before today. */
export const COINGECKO_HISTORY_DAYS = 365;

const DAY_MS = 86_400_000;

export const coingeckoFxConfig = z.strictObject({
  apiUrl: z.url().default('https://api.coingecko.com/api/v3'),
  /** The demo API key. Absent: keyless calls, with a lower rate limit. */
  apiKey: z.string().min(1).optional(),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type CoingeckoFxConfig = z.infer<typeof coingeckoFxConfig>;

type Json = Record<string, any>;

export class CoingeckoFxSource extends BaseDriver implements FxSource {
  readonly currencies: ReadonlySet<string> = new Set(Object.keys(COINGECKO_IDS));
  private readonly cfg: CoingeckoFxConfig;
  private readonly fetchFn: FetchFn;
  private readonly clock: Clock;

  constructor(cfg: Record<string, unknown> = {}, deps: DriverDeps = {}) {
    super('coingecko', FX_SPEC_VERSION, ['history']);
    this.cfg = coingeckoFxConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    this.clock = deps.clock ?? systemClock;
  }

  async latest(currencies: readonly string[]): Promise<FxQuote[]> {
    const asked = pricedOf(this.currencies, currencies);
    if (asked.length === 0) return [];
    const ids = asked.map((c) => COINGECKO_IDS[c]).join(',');
    const body = (await this.get('latest', `/simple/price?ids=${ids}&vs_currencies=usd&precision=full&include_last_updated_at=true`)) as Json;
    const today = fxDay(this.clock.date());
    return asked.flatMap((currency) => {
      const entry = body[COINGECKO_IDS[currency] as string] as Json | undefined;
      const value = typeof entry?.usd === 'number' ? String(entry.usd) : '';
      const day = typeof entry?.last_updated_at === 'number' ? fxDay(new Date(entry.last_updated_at * 1000)) : today;
      return positiveDecimal(value) ? [{ currency, day, value, quoted: 'usd_per_unit' as const }] : [];
    });
  }

  async history(currencies: readonly string[], from: string, to: string): Promise<FxQuote[]> {
    const floor = fxDay(new Date(this.clock.now() - COINGECKO_HISTORY_DAYS * DAY_MS));
    const start = from < floor ? floor : from;
    if (start > to) return [];
    const fromS = Date.parse(`${start}T00:00:00Z`) / 1000;
    const toS = (Date.parse(`${to}T00:00:00Z`) + DAY_MS) / 1000 - 1;
    return eachCode(pricedOf(this.currencies, currencies), async (currency) => {
      const body = (await this.get('history', `/coins/${COINGECKO_IDS[currency]}/market_chart/range?vs_currency=usd&from=${fromS}&to=${toS}`)) as Json;
      if (!Array.isArray(body.prices)) throw fetchError('coingecko', 'history', undefined, 'the answer has no prices');
      const byDay = new Map<string, string>();
      for (const point of body.prices as unknown[]) {
        if (!Array.isArray(point) || typeof point[0] !== 'number' || typeof point[1] !== 'number') continue;
        byDay.set(fxDay(new Date(point[0])), String(point[1]));
      }
      return [...byDay]
        .filter(([day, value]) => day >= from && day <= to && positiveDecimal(value))
        .map(([day, value]) => ({ currency, day, value, quoted: 'usd_per_unit' as const }));
    });
  }

  private async get(operation: string, path: string): Promise<unknown> {
    const headers = this.cfg.apiKey ? { 'x-cg-demo-api-key': this.cfg.apiKey } : undefined;
    const body = await fxGet(this.fetchFn, { driver: 'coingecko', operation, url: `${this.cfg.apiUrl}${path}`, timeoutMs: this.cfg.timeoutMs, ...(headers ? { headers } : {}) });
    if (typeof body !== 'object' || body === null) throw fetchError('coingecko', operation, undefined, 'the answer is not an object');
    return body;
  }
}

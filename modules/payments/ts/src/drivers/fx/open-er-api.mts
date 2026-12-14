// ExchangeRate-API's open endpoint (open.er-api.com): every fiat currency of the fx list, no key,
// updated once a day. It gives no past days. The day of a rate is the UTC day of its update time.
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { FX_BASE, FX_FIAT_CODES } from '../../services/fx-currencies.mts';
import { fxGet, pricedOf } from '../../services/fx-http.mts';
import type { DriverDeps, FetchFn } from '../../services/provider-http.mts';
import { FX_SPEC_VERSION, fetchError, type FxQuote, type FxSource, fxDay, noHistory, perUsdQuotes } from './contract.mts';

export const openErApiFxConfig = z.strictObject({
  apiUrl: z.url().default('https://open.er-api.com/v6'),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type OpenErApiFxConfig = z.infer<typeof openErApiFxConfig>;

export class OpenErApiFxSource extends BaseDriver implements FxSource {
  readonly currencies: ReadonlySet<string> = new Set(FX_FIAT_CODES.filter((c) => c !== FX_BASE));
  private readonly cfg: OpenErApiFxConfig;
  private readonly fetchFn: FetchFn;

  constructor(cfg: Record<string, unknown> = {}, deps: DriverDeps = {}) {
    super('open-er-api', FX_SPEC_VERSION, []);
    this.cfg = openErApiFxConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
  }

  async latest(currencies: readonly string[]): Promise<FxQuote[]> {
    const asked = pricedOf(this.currencies, currencies);
    if (asked.length === 0) return [];
    const answer = await fxGet(this.fetchFn, { driver: 'open-er-api', operation: 'latest', url: `${this.cfg.apiUrl}/latest/${FX_BASE}`, timeoutMs: this.cfg.timeoutMs });
    const body = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
    if (body.result !== 'success') throw fetchError('open-er-api', 'latest', undefined, `the answer has result "${String(body.result ?? 'none')}"`);
    if (typeof body.time_last_update_unix !== 'number') throw fetchError('open-er-api', 'latest', undefined, 'the answer has no update time');
    return perUsdQuotes(fxDay(new Date(body.time_last_update_unix * 1000)), body.rates, asked);
  }

  async history(_currencies: readonly string[], _from: string, _to: string): Promise<FxQuote[]> {
    throw noHistory('open-er-api');
  }
}

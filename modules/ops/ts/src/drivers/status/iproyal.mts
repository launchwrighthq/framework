import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const iproyalStatusConfig = z.strictObject({
  /** The account API token, sent as the `X-Access-Token` header. */
  apiKey: z.string().min(1),
  /** The balance in USD under which the account needs a person. */
  minBalance: z.number().default(0),
  url: z.url().default('https://apid.iproyal.com/v1/reseller/balance'),
});

/**
 * IPRoyal: `GET /v1/reseller/balance` answers the account balance in USD as a bare JSON number.
 * It reads the balance and not the residential traffic: `resi-api.iproyal.com/v1/me` answers 401
 * `residential_api_not_enabled` to an account API token while the residential API is off.
 */
export class IproyalStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof iproyalStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('iproyal', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = iproyalStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const headers = { 'x-access-token': this.cfg.apiKey };
    const { body } = await requestJson(this.fetchFn, 'status', 'iproyal', { url: this.cfg.url, headers });
    const balance = readBody(z.number(), body, 'status', 'iproyal', 'balance');
    return balanceReading(money(balance, 'USD'), this.cfg.minBalance);
  }
}

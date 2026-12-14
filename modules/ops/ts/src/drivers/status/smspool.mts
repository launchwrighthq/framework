import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const smspoolStatusConfig = z.strictObject({
  /** The API key of the settings page, sent as a bearer token. */
  apiKey: z.string().min(1),
  /** USD of balance below which the account needs a person. */
  minBalance: z.number().default(5),
  url: z.url().default('https://api.smspool.net'),
});

/** The balance is a decimal string with two decimals, for example `"5.00"`. */
const answer = z.object({ balance: z.string().regex(/^-?\d+(\.\d+)?$/) });

/** SMSPool: `POST /request/balance` answers the account balance in USD. */
export class SmspoolStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof smspoolStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('smspool', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = smspoolStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'smspool', {
      method: 'POST',
      url: `${this.cfg.url}/request/balance`,
      headers: { authorization: `Bearer ${this.cfg.apiKey}` },
    });
    const { balance } = readBody(answer, body, 'status', 'smspool', 'balance');
    return balanceReading(money(balance, 'USD'), this.cfg.minBalance);
  }
}

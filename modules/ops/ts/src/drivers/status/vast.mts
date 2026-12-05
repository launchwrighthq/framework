import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const vastStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  /** USD of credit below which the account needs a person. */
  minBalance: z.number().default(25),
  url: z.url().default('https://console.vast.ai/api/v0'),
});

/** Only the field the probe reads. vast.ai returns the whole user record. */
const user = z.object({ credit: z.number() });

/** vast.ai: `GET /users/current/`. The account is prepaid, so `credit` is the money left. */
export class VastStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof vastStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('vast', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = vastStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'vast', {
      url: `${this.cfg.url}/users/current/`,
      headers: { authorization: `Bearer ${this.cfg.apiKey}` },
    });
    const { credit } = readBody(user, body, 'status', 'vast', 'user');
    return balanceReading(money(credit, 'USD'), this.cfg.minBalance);
  }
}

import { BaseDriver, z } from '@launchwrighthq/kernel';
import { captchaBalance } from '../../services/captcha-balance.mts';
import { type FetchLike, globalFetch, type HttpOptions } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const anticaptchaStatusConfig = z.strictObject({
  /** The account key, sent as `clientKey` in the JSON body. */
  apiKey: z.string().min(1),
  /** USD of balance below which the account needs a person. */
  minBalance: z.number().default(5),
  url: z.url().default('https://api.anti-captcha.com/getBalance'),
});

/** Anti-Captcha: `POST /getBalance` answers the account balance in USD. */
export class AnticaptchaStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof anticaptchaStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('anticaptcha', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = anticaptchaStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const balance = await captchaBalance(this.fetchFn, 'anticaptcha', this.cfg.url, this.cfg.apiKey);
    return balanceReading(money(balance, 'USD'), this.cfg.minBalance);
  }
}

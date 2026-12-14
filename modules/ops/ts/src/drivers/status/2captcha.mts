import { BaseDriver, z } from '@launchwrighthq/kernel';
import { captchaBalance } from '../../services/captcha-balance.mts';
import { type FetchLike, globalFetch, type HttpOptions } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const twocaptchaStatusConfig = z.strictObject({
  /** The account key, sent as `clientKey` in the JSON body. */
  apiKey: z.string().min(1),
  /** USD of balance below which the account needs a person. */
  minBalance: z.number().default(5),
  url: z.url().default('https://api.2captcha.com/getBalance'),
});

/** 2Captcha, driver name `2captcha`: `POST /getBalance` of API v2 answers the account balance in USD. */
export class TwocaptchaStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof twocaptchaStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('2captcha', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = twocaptchaStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const balance = await captchaBalance(this.fetchFn, '2captcha', this.cfg.url, this.cfg.apiKey);
    return balanceReading(money(balance, 'USD'), this.cfg.minBalance);
  }
}

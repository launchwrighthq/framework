import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const textverifiedStatusConfig = z.strictObject({
  /** The account user name: the email of the sign-up. */
  username: z.string().min(1),
  /** The primary API key of the account. */
  apiKey: z.string().min(1),
  /** USD of credit below which the account needs a person. */
  minBalance: z.number().default(10),
  url: z.url().default('https://www.textverified.com/api/pub/v2'),
});

const bearer = z.object({ token: z.string().min(1) });
const account = z.object({ currentBalance: z.number() });

/**
 * TextVerified: `POST /auth` with headers `X-API-USERNAME` and `X-API-KEY` gives a short-lived
 * bearer token, then `GET /account/me` gives `currentBalance`. TextVerified prices in USD, so the
 * balance reads as USD. The detail never names the user name, which is an email.
 */
export class TextverifiedStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof textverifiedStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('textverified', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = textverifiedStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const auth = await requestJson(this.fetchFn, 'status', 'textverified', {
      method: 'POST',
      url: `${this.cfg.url}/auth`,
      headers: { 'x-api-username': this.cfg.username, 'x-api-key': this.cfg.apiKey },
    });
    const { token } = readBody(bearer, auth.body, 'status', 'textverified', 'bearer token');
    const me = await requestJson(this.fetchFn, 'status', 'textverified', { url: `${this.cfg.url}/account/me`, headers: { authorization: `Bearer ${token}` } });
    const { currentBalance } = readBody(account, me.body, 'status', 'textverified', 'account');
    return balanceReading(money(currentBalance, 'USD'), this.cfg.minBalance);
  }
}

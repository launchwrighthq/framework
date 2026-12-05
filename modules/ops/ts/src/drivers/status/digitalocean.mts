import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { formatMoney, fromMinor, money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const digitaloceanStatusConfig = z.strictObject({
  /** A read-scoped personal access token. */
  token: z.string().min(1),
  /** USD of credit below which the account needs a person. */
  minBalance: z.number().default(25),
  url: z.url().default('https://api.digitalocean.com/v2'),
});

const account = z.object({ account: z.object({ status: z.string(), status_message: z.string().nullish() }) });
/** Every amount is a decimal string in this API. */
const balance = z.object({ account_balance: z.string(), month_to_date_balance: z.string(), month_to_date_usage: z.string() });

/**
 * DigitalOcean: `GET /account`, then `GET /customers/my/balance`.
 *
 * An account that is not `active` (a failed charge moves it to `warning`, then `locked`) reads
 * not ok before the balance is read. The money left is `-month_to_date_balance`: a negative
 * balance is credit the account holds. `account_balance` holds the prepayment before this month's
 * usage, so it would overstate the credit by everything spent this month.
 */
export class DigitaloceanStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof digitaloceanStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('digitalocean', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = digitaloceanStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private async get(path: string): Promise<unknown> {
    const headers = { authorization: `Bearer ${this.cfg.token}` };
    return (await requestJson(this.fetchFn, 'status', 'digitalocean', { url: `${this.cfg.url}${path}`, headers })).body;
  }

  async probe(): Promise<StatusReading> {
    const acct = readBody(account, await this.get('/account'), 'status', 'digitalocean', 'account').account;
    if (acct.status !== 'active') {
      const why = acct.status_message?.trim();
      return { ok: false, detail: `the account is ${acct.status}${why ? `: ${why}` : ''}` };
    }
    const b = readBody(balance, await this.get('/customers/my/balance'), 'status', 'digitalocean', 'balance');
    const mtd = money(b.month_to_date_balance, 'USD');
    const left = fromMinor(-mtd.minor, 'USD');
    return balanceReading(left, this.cfg.minBalance, `${formatMoney(money(b.month_to_date_usage, 'USD'))} used this month`);
  }
}

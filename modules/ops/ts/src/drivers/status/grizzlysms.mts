import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, requestText } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const grizzlysmsStatusConfig = z.strictObject({
  /** The API key of the settings page. The protocol takes it in the query string only. */
  apiKey: z.string().min(1),
  /** The balance below which the account needs a person, in `currency`. */
  minBalance: z.number().default(5),
  /** The account currency. The API answers a bare number with no currency. */
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  url: z.url().default('https://api.grizzlysms.com/stubs/handler_api.php'),
});

const BALANCE = /^ACCESS_BALANCE:(-?\d+(?:\.\d+)?)$/;
/** An answer that is one protocol word, such as `BAD_KEY`. */
const WORD = /^[A-Z_]{1,64}$/;

/**
 * GrizzlySMS: `action=getBalance` of its SMS-Activate protocol answers `ACCESS_BALANCE:<amount>`
 * as text. The protocol documents the key in the query string only, so no message, context or
 * detail names the URL: the kernel request keeps the host and the status only.
 */
export class GrizzlysmsStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof grizzlysmsStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('grizzlysms', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = grizzlysmsStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const url = `${this.cfg.url}?api_key=${encodeURIComponent(this.cfg.apiKey)}&action=getBalance`;
    const { status, text } = await requestText(this.fetchFn, 'status', 'grizzlysms', { url }, { allow: [400], accept: 'text/plain' });
    const answer = text.trim();
    const amount = BALANCE.exec(answer)?.[1];
    if (amount !== undefined) return balanceReading(money(amount, this.cfg.currency), this.cfg.minBalance);
    const context = { supplier: 'grizzlysms', status };
    if (answer === 'BAD_KEY') throw new LaunchwrightError('ops.status.auth', 'grizzlysms: getBalance answered BAD_KEY', { context });
    if (WORD.test(answer)) throw new LaunchwrightError('ops.status.http', `grizzlysms: getBalance answered ${answer}`, { context });
    throw new LaunchwrightError('ops.status.read', 'grizzlysms: getBalance answered no ACCESS_BALANCE line', { context });
  }
}

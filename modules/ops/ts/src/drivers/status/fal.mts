import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const falStatusConfig = z.strictObject({
  /** A fal key with the `billing:usage:read` permission, such as one on the `READONLY` preset. */
  apiKey: z.string().min(1),
  /** Credit in the account currency below which the account needs a person. */
  minBalance: z.number().default(10),
  url: z.url().default('https://api.fal.ai/v1'),
});

const billing = z.object({ credits: z.object({ current_balance: z.number(), currency: z.string().regex(/^[A-Za-z]{3}$/) }) });

/**
 * fal: `GET /account/billing?expand=credits` with header `Authorization: Key <key>`. The account
 * is prepaid, so `current_balance` is the money left. An inference-only key answers 403.
 */
export class FalStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof falStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('fal', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = falStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'fal', {
      url: `${this.cfg.url}/account/billing?expand=credits`,
      headers: { authorization: `Key ${this.cfg.apiKey}` },
    });
    const { credits } = readBody(billing, body, 'status', 'fal', 'billing');
    return balanceReading(money(credits.current_balance, credits.currency.toUpperCase()), this.cfg.minBalance);
  }
}

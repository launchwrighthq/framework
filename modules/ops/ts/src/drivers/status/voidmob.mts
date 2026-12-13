import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { fromMinor } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const voidmobStatusConfig = z.strictObject({
  /** A VoidMob API key, `vmk_live_...`. The `view` permission is enough. */
  apiKey: z.string().min(1),
  /** USD of wallet balance below which the account needs a person. */
  minBalance: z.number().default(10),
  url: z.url().default('https://dashboard.voidmob.com/api/v1'),
});

const me = z.object({ data: z.object({ balance: z.object({ amount_cents: z.number().int(), currency: z.literal('USD') }) }) });

/** VoidMob: `GET /me`. The wallet is prepaid, so `balance.amount_cents` is the money left. */
export class VoidmobStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof voidmobStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('voidmob', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = voidmobStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'voidmob', { url: `${this.cfg.url}/me`, headers: { authorization: `Bearer ${this.cfg.apiKey}` } });
    const { balance } = readBody(me, body, 'status', 'voidmob', 'account').data;
    return balanceReading(fromMinor(balance.amount_cents, balance.currency), this.cfg.minBalance);
  }
}

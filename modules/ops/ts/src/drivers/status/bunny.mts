import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { formatMoney, money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const bunnyStatusConfig = z.strictObject({
  /** The account API key (header `AccessKey`). */
  apiKey: z.string().min(1),
  minBalance: z.number().default(20),
  /** The currency of the account balance. */
  currency: z.string().default('USD'),
  url: z.url().default('https://api.bunny.net'),
});

const billing = z.object({ Balance: z.number(), ThisMonthCharges: z.number().nullish() });

/** Bunny: `GET /billing`. The account is prepaid, so `Balance` is the money left. */
export class BunnyStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof bunnyStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('bunny', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = bunnyStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'bunny', { url: `${this.cfg.url}/billing`, headers: { AccessKey: this.cfg.apiKey } });
    const b = readBody(billing, body, 'status', 'bunny', 'billing');
    const charges = b.ThisMonthCharges == null ? undefined : `${formatMoney(money(b.ThisMonthCharges, this.cfg.currency))} charged this month`;
    return balanceReading(money(b.Balance, this.cfg.currency), this.cfg.minBalance, charges);
  }
}

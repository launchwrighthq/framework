import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const deepseekStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  minBalance: z.number().default(10),
  /** The balance to compare when the account holds more than one currency. Default: the first. */
  currency: z.string().min(1).optional(),
  url: z.url().default('https://api.deepseek.com'),
});

const balance = z.object({
  is_available: z.boolean(),
  balance_infos: z.array(z.object({ currency: z.string(), total_balance: z.string().regex(/^-?\d+(\.\d+)?$/) })),
});

/**
 * DeepSeek: `GET /user/balance`. Each amount is a decimal string. `is_available: false` is the
 * supplier saying that the API now refuses calls, so it reads not ok whatever the balance.
 */
export class DeepseekStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof deepseekStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('deepseek', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = deepseekStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'deepseek', { url: `${this.cfg.url}/user/balance`, headers: { authorization: `Bearer ${this.cfg.apiKey}` } });
    const b = readBody(balance, body, 'status', 'deepseek', 'balance');
    const wanted = this.cfg.currency?.toUpperCase();
    const chosen = wanted === undefined ? b.balance_infos[0] : b.balance_infos.find((i) => i.currency.toUpperCase() === wanted);
    if (chosen === undefined) {
      const held = b.balance_infos.map((i) => i.currency).join(', ') || 'none';
      throw new LaunchwrightError('ops.status.read', `deepseek: no ${wanted === undefined ? '' : `${wanted} `}balance in the answer (held: ${held})`, {
        context: { supplier: 'deepseek', field: 'balance_infos' },
      });
    }
    const reading = balanceReading(money(chosen.total_balance, chosen.currency.toUpperCase()), this.cfg.minBalance);
    if (!b.is_available) return { ...reading, ok: false, detail: `${reading.detail ?? ''}; DeepSeek reports the balance is not available for use` };
    return reading;
  }
}

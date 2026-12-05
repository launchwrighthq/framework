import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson, secondary } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { balanceReading } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const openrouterStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  minBalance: z.number().default(10),
  url: z.url().default('https://openrouter.ai/api/v1'),
});

const keyInfo = z.object({ data: z.object({ limit_remaining: z.number().nullish(), usage: z.number().nullish() }) });
const credits = z.object({ data: z.object({ total_credits: z.number(), total_usage: z.number() }) });

/**
 * OpenRouter: `GET /key` proves the key. The balance is the account credit from `GET /credits`
 * (total credits less total usage). `/credits` needs a management key, so for another key the
 * balance is the key's own remaining cap. A key with no cap and no credit access has no balance.
 */
export class OpenrouterStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof openrouterStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('openrouter', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = openrouterStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const headers = { authorization: `Bearer ${this.cfg.apiKey}` };
    const k = await requestJson(this.fetchFn, 'status', 'openrouter', { url: `${this.cfg.url}/key`, headers });
    const key = readBody(keyInfo, k.body, 'status', 'openrouter', 'key').data;
    const used = `${(key.usage ?? 0).toFixed(2)} USD used in all`;
    const credit = await secondary('status', async () => {
      const c = await requestJson(this.fetchFn, 'status', 'openrouter', { url: `${this.cfg.url}/credits`, headers });
      const d = readBody(credits, c.body, 'status', 'openrouter', 'credits').data;
      return d.total_credits - d.total_usage;
    });
    if (credit.kind === 'ok') return balanceReading(money(credit.value, 'USD'), this.cfg.minBalance, `account credit, ${used}`);
    if (key.limit_remaining != null) return balanceReading(money(key.limit_remaining, 'USD'), this.cfg.minBalance, `the key's remaining cap, ${used}`);
    return { ok: true, detail: `key accepted, ${used}; no balance readable: the key has no cap, and /credits needs a management key` };
  }
}

import { BaseDriver, systemClock, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson, secondary } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusCapability, type StatusProbe, type StatusReading } from './contract.mts';

export const openaiStatusConfig = z
  .strictObject({
    /** An inference key: the probe proves it with `GET /models`. */
    apiKey: z.string().min(1),
    /** An admin key, the only key that reads spend. OpenAI has no balance API. */
    adminKey: z.string().min(1).optional(),
    /** The month-to-date spend in USD at which the account needs a person. Needs `adminKey`. */
    maxMonthlySpend: z.number().positive().optional(),
    url: z.url().default('https://api.openai.com/v1'),
  })
  .superRefine((v, ctx) => {
    if (v.maxMonthlySpend !== undefined && v.adminKey === undefined) {
      ctx.addIssue({ code: 'custom', path: ['adminKey'], message: 'maxMonthlySpend needs adminKey: only an admin key reads spend' });
    }
  });

const modelList = z.object({ data: z.array(z.object({ id: z.string() })) });
const costs = z.object({
  data: z.array(z.object({ results: z.array(z.object({ amount: z.object({ value: z.number().nullish() }).nullish() })).nullish() })),
});

/** Seconds since the epoch at 00:00 UTC on the first day of the month of `at`. */
const monthStart = (at: Date): number => Math.floor(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1) / 1000);

/**
 * OpenAI: `GET /models` proves the key. With `adminKey`, `GET /organization/costs` from the start
 * of the month gives the spend, and with `maxMonthlySpend` the reading carries a quota in USD. A
 * spend that cannot be read keeps the reading ok and says why in the detail.
 */
export class OpenaiStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof openaiStatusConfig>;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    const parsed = openaiStatusConfig.parse(cfg);
    super('openai', STATUS_SPEC_VERSION, parsed.maxMonthlySpend === undefined ? ['auth'] : (['auth', 'quota'] satisfies StatusCapability[]));
    this.cfg = parsed;
    this.fetchFn = opts.fetch ?? globalFetch;
    this.now = opts.now ?? (() => systemClock.date());
  }

  async probe(): Promise<StatusReading> {
    const res = await requestJson(this.fetchFn, 'status', 'openai', { url: `${this.cfg.url}/models?limit=1`, headers: { authorization: `Bearer ${this.cfg.apiKey}` } });
    readBody(modelList, res.body, 'status', 'openai', 'models');
    const adminKey = this.cfg.adminKey;
    if (adminKey === undefined) return { ok: true, detail: 'key accepted; spend not read (set adminKey)' };
    const spend = await secondary('status', async () => {
      const r = await requestJson(this.fetchFn, 'status', 'openai', {
        url: `${this.cfg.url}/organization/costs?start_time=${monthStart(this.now())}&limit=180`,
        headers: { authorization: `Bearer ${adminKey}` },
      });
      let total = 0;
      for (const bucket of readBody(costs, r.body, 'status', 'openai', 'costs').data) for (const x of bucket.results ?? []) total += x.amount?.value ?? 0;
      return Math.round(total * 100) / 100;
    });
    if (spend.kind === 'forbidden') return { ok: true, detail: 'key accepted; adminKey cannot read organization costs (it must be an admin key)' };
    if (spend.kind === 'failed') return { ok: true, detail: `key accepted; spend not read: ${spend.why}` };
    const ceiling = this.cfg.maxMonthlySpend;
    if (ceiling === undefined) return { ok: true, detail: `key accepted, ${spend.value.toFixed(2)} USD spent this month` };
    const ok = spend.value < ceiling;
    const head = `${spend.value.toFixed(2)} of ${ceiling} USD spent this month`;
    return { ok, quota: { used: spend.value, limit: ceiling, unit: 'USD' }, detail: ok ? head : `${head}, at or over the ceiling` };
  }
}

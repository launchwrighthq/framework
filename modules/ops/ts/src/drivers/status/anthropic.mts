import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson, secondary } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusCapability, type StatusProbe, type StatusReading } from './contract.mts';

/** The Claude API version that the probe sends in `anthropic-version`. */
const API_VERSION = '2026-10-21';
/** Daily buckets of one month fit in one page of this size. */
const PAGE = 31;
/** A month needs one page. More pages mean the answer is not the one the probe asked for. */
const MAX_PAGES = 3;

export const anthropicStatusConfig = z
  .strictObject({
    /** An inference key: the probe proves it with `GET /models`. */
    apiKey: z.string().min(1).optional(),
    /** An Admin API key (`sk-ant-admin...`), the only key that reads the cost report. */
    adminKey: z.string().min(1).optional(),
    /** The month-to-date spend in USD at which the account needs a person. Needs `adminKey`. */
    maxMonthlySpend: z.number().positive().optional(),
    url: z.url().default('https://api.anthropic.com/v1'),
  })
  .superRefine((v, ctx) => {
    if (v.apiKey === undefined && v.adminKey === undefined) {
      ctx.addIssue({ code: 'custom', path: ['adminKey'], message: 'set adminKey, apiKey or both' });
    }
    if (v.maxMonthlySpend !== undefined && v.adminKey === undefined) {
      ctx.addIssue({ code: 'custom', path: ['adminKey'], message: 'maxMonthlySpend needs adminKey: only an admin key reads the cost report' });
    }
  });

const modelList = z.object({ data: z.array(z.object({ id: z.string() })) });
/** `amount` is a decimal string in US cents: `"123.45"` is 1.2345 USD. */
const costReport = z.object({
  data: z.array(z.object({ results: z.array(z.object({ amount: z.string().regex(/^-?\d+(\.\d+)?$/) })) })),
  has_more: z.boolean(),
  next_page: z.string().nullish(),
});

/** 00:00 UTC on the first day of the month of `at`, in RFC 3339. */
const monthStart = (at: Date): string => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)).toISOString().replace('.000Z', 'Z');

/**
 * Anthropic: `GET /models` proves `apiKey`. With `adminKey`, `GET /organizations/cost_report` in
 * daily buckets from the start of the month gives the spend, and with `maxMonthlySpend` the
 * reading carries a quota in USD. The API has no balance read. With both keys, a cost report that
 * fails keeps the reading ok and says why in the detail. With `adminKey` alone, the report is the
 * credential check.
 */
export class AnthropicStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof anthropicStatusConfig>;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    const parsed = anthropicStatusConfig.parse(cfg);
    super('anthropic', STATUS_SPEC_VERSION, parsed.maxMonthlySpend === undefined ? ['auth'] : (['auth', 'quota'] satisfies StatusCapability[]));
    this.cfg = parsed;
    this.fetchFn = opts.fetch ?? globalFetch;
    this.now = opts.now ?? (() => systemClock.date());
  }

  private async get(path: string, key: string): Promise<unknown> {
    const headers = { 'x-api-key': key, 'anthropic-version': API_VERSION };
    return (await requestJson(this.fetchFn, 'status', 'anthropic', { url: `${this.cfg.url}${path}`, headers })).body;
  }

  /** The month-to-date spend in USD, rounded to cents. */
  private async spend(adminKey: string): Promise<number> {
    let cents = 0;
    let page: string | null | undefined;
    for (let n = 0; n < MAX_PAGES; n += 1) {
      const cursor = page ? `&page=${encodeURIComponent(page)}` : '';
      const path = `/organizations/cost_report?starting_at=${encodeURIComponent(monthStart(this.now()))}&limit=${PAGE}${cursor}`;
      const report = readBody(costReport, await this.get(path, adminKey), 'status', 'anthropic', 'cost report');
      for (const bucket of report.data) for (const r of bucket.results) cents += Number(r.amount);
      if (!report.has_more || !report.next_page) return Math.round(cents) / 100;
      page = report.next_page;
    }
    throw new LaunchwrightError('ops.status.read', `anthropic: the cost report has more than ${MAX_PAGES} pages for one month`, { context: { supplier: 'anthropic' } });
  }

  async probe(): Promise<StatusReading> {
    const { apiKey, adminKey } = this.cfg;
    if (apiKey !== undefined) readBody(modelList, await this.get('/models?limit=1', apiKey), 'status', 'anthropic', 'models');
    if (adminKey === undefined) return { ok: true, detail: 'key accepted; spend not read (set adminKey)' };
    let spent: number;
    if (apiKey === undefined) {
      spent = await this.spend(adminKey);
    } else {
      const read = await secondary('status', () => this.spend(adminKey));
      if (read.kind === 'forbidden') return { ok: true, detail: 'key accepted; adminKey cannot read the cost report (it must be an Admin API key)' };
      if (read.kind === 'failed') return { ok: true, detail: `key accepted; spend not read: ${read.why}` };
      spent = read.value;
    }
    const ceiling = this.cfg.maxMonthlySpend;
    if (ceiling === undefined) return { ok: true, detail: `${spent.toFixed(2)} USD spent this month` };
    const ok = spent < ceiling;
    const head = `${spent.toFixed(2)} of ${ceiling} USD spent this month`;
    return { ok, quota: { used: spent, limit: ceiling, unit: 'USD' }, detail: ok ? head : `${head}, at or over the ceiling` };
  }
}

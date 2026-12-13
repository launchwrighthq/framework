import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest, readProviderBody, statusSuffix } from '@launchwrighthq/kernel/fetch';
import { inWindow, siteHost } from '../../services/seo-window.mts';
import {
  SEARCH_CONSOLE_AREA,
  SEARCH_CONSOLE_SPEC_VERSION,
  type SearchConsoleDriver,
  type SearchConsoleReport,
  type SearchConsoleRow,
  type SearchConsoleSite,
  type SearchConsoleWindow,
} from './contract.mts';

export const bingSearchConsoleConfig = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).default('https://ssl.bing.com/webmaster/api.svc/json'),
  timeoutMs: z.number().int().positive().default(30_000),
});
export type BingSearchConsoleConfig = z.infer<typeof bingSearchConsoleConfig>;

/** One bucket of either report. `Query` holds the query, or the page address in `GetPageStats`. */
const bucket = z.object({
  Query: z.string().optional(),
  Url: z.string().optional(),
  Date: z.string(),
  Clicks: z.number(),
  Impressions: z.number(),
  AvgImpressionPosition: z.number(),
});
const answer = z.object({ d: z.array(z.unknown()).nullable().default([]) });

/** Bing answers 400 with `InvalidApiKey` or `NotAuthorized` for a key or a site that it refuses. */
const bingStatus = (status: number): string => (status === 400 ? 'auth' : statusSuffix(status));

/** `/Date(1796774400000)/` or `/Date(1796774400000-0800)/` to a UTC `YYYY-MM-DD`, else null. */
export function bingDay(stamp: string): string | null {
  const ms = /\/Date\((-?\d+)/.exec(stamp)?.[1];
  if (ms === undefined) return null;
  const at = new Date(Number(ms));
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/** The verified site URL that Bing names: `sc-domain:example.com` becomes `https://example.com/`. */
export function bingSiteUrl(address: string): string {
  return /^https?:\/\//i.test(address) ? address : `https://${siteHost(address)}/`;
}

/**
 * Bing Webmaster Tools with the API key of the account. `GetQueryStats` and `GetPageStats` take no
 * date range: each answers its stored buckets, each stamped with its day, and the driver keeps the
 * buckets of the window. Bing reports no CTR; the position is `AvgImpressionPosition`. A bucket
 * that does not parse is left out, so one odd row never stops the import.
 */
export class BingSearchConsole extends BaseDriver implements SearchConsoleDriver {
  readonly maxDays = 180;
  readonly config: BingSearchConsoleConfig;
  private readonly fetch: ProviderFetch<string>;

  constructor(cfg: Record<string, unknown> = {}, deps: { fetch?: typeof fetch } = {}) {
    super('bing', SEARCH_CONSOLE_SPEC_VERSION, ['queries', 'pages']);
    this.config = bingSearchConsoleConfig.parse(cfg);
    this.fetch = (deps.fetch ?? globalThis.fetch) as ProviderFetch<string>;
  }

  async read(report: SearchConsoleReport, site: SearchConsoleSite, window: SearchConsoleWindow): Promise<SearchConsoleRow[]> {
    const method = report === 'queries' ? 'GetQueryStats' : 'GetPageStats';
    const query = new URLSearchParams({ siteUrl: bingSiteUrl(site.address), apikey: site.credential });
    const res = await providerRequest(this.fetch, {
      area: SEARCH_CONSOLE_AREA,
      supplier: this.name,
      what: method,
      timeoutMs: this.config.timeoutMs,
      classify: bingStatus,
      req: { url: `${this.config.endpoint}/${method}?${query.toString()}` },
    });
    const buckets = readProviderBody(answer, res.body ?? {}, { area: SEARCH_CONSOLE_AREA, supplier: this.name, what: method }).d ?? [];
    const out: SearchConsoleRow[] = [];
    for (const raw of buckets) {
      const b = bucket.safeParse(raw);
      if (!b.success) continue;
      const day = bingDay(b.data.Date);
      const key = report === 'pages' ? (b.data.Url ?? b.data.Query) : b.data.Query;
      if (day === null || key === undefined || key === '' || !inWindow(day, window)) continue;
      out.push({ day, key, clicks: b.data.Clicks, impressions: b.data.Impressions, position: b.data.AvgImpressionPosition });
    }
    return out;
  }
}

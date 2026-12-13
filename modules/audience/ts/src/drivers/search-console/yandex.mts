import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest, readProviderBody } from '@launchwrighthq/kernel/fetch';
import { siteHost, unsupportedReport, windowDays } from '../../services/seo-window.mts';
import {
  SEARCH_CONSOLE_AREA,
  SEARCH_CONSOLE_SPEC_VERSION,
  type SearchConsoleDriver,
  type SearchConsoleReport,
  type SearchConsoleRow,
  type SearchConsoleSite,
  type SearchConsoleWindow,
} from './contract.mts';

/** Config of the `yandex` driver. `limit` is the page size of the popular queries report; Yandex answers 500 at most. */
export const yandexSearchConsoleConfig = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).default('https://api.webmaster.yandex.net/v4'),
  timeoutMs: z.number().int().positive().default(30_000),
  limit: z.number().int().min(1).max(500).default(500),
});
export type YandexSearchConsoleConfig = z.infer<typeof yandexSearchConsoleConfig>;

const INDICATORS = ['TOTAL_SHOWS', 'TOTAL_CLICKS', 'AVG_SHOW_POSITION'];
const user = z.object({ user_id: z.number() });
const hosts = z.object({ hosts: z.array(z.object({ host_id: z.string(), ascii_host_url: z.string().optional() })) });
const popular = z.object({
  count: z.number().optional(),
  queries: z.array(
    z.object({
      query_text: z.string(),
      indicators: z.object({ TOTAL_SHOWS: z.number().nullish(), TOTAL_CLICKS: z.number().nullish(), AVG_SHOW_POSITION: z.number().nullish() }),
    }),
  ),
});

/**
 * Yandex Webmaster API v4 with an OAuth token. The user id comes from `/user`, the host id from
 * `/user/{id}/hosts`: the host whose id or address names the site. The popular queries report sums
 * its date range, so the driver reads one day per call, a page of `limit` queries at a time.
 * Yandex has no report of clicks per page, so the driver has no `pages`.
 */
export class YandexSearchConsole extends BaseDriver implements SearchConsoleDriver {
  readonly maxDays = 180;
  readonly config: YandexSearchConsoleConfig;
  private readonly fetch: ProviderFetch<string>;

  constructor(cfg: Record<string, unknown> = {}, deps: { fetch?: typeof fetch } = {}) {
    super('yandex', SEARCH_CONSOLE_SPEC_VERSION, ['queries']);
    this.config = yandexSearchConsoleConfig.parse(cfg);
    this.fetch = (deps.fetch ?? globalThis.fetch) as ProviderFetch<string>;
  }

  async read(report: SearchConsoleReport, site: SearchConsoleSite, window: SearchConsoleWindow): Promise<SearchConsoleRow[]> {
    if (!this.supports(report)) throw unsupportedReport(this.name, report);
    const auth = { authorization: `OAuth ${site.credential}` };
    const base = await this.hostPath(site, auth);
    const out: SearchConsoleRow[] = [];
    for (const day of windowDays(window)) {
      for (let offset = 0; ; offset += this.config.limit) {
        const params = new URLSearchParams({ order_by: 'TOTAL_SHOWS', date_from: day, date_to: day, offset: String(offset), limit: String(this.config.limit) });
        for (const indicator of INDICATORS) params.append('query_indicator', indicator);
        const page = await this.get(popular, `${base}/search-queries/popular?${params.toString()}`, 'popular queries', auth);
        for (const q of page.queries) {
          if (q.query_text === '') continue;
          const i = q.indicators;
          out.push({ day, key: q.query_text, clicks: i.TOTAL_CLICKS ?? 0, impressions: i.TOTAL_SHOWS ?? 0, position: i.AVG_SHOW_POSITION ?? 0 });
        }
        if (page.queries.length < this.config.limit || offset + page.queries.length >= (page.count ?? 0)) break;
      }
    }
    return out;
  }

  /** `/user/{id}/hosts/{host id}` of the site. */
  private async hostPath(site: SearchConsoleSite, auth: Record<string, string>): Promise<string> {
    const uid = (await this.get(user, '/user', 'user', auth)).user_id;
    const list = (await this.get(hosts, `/user/${uid}/hosts`, 'hosts', auth)).hosts;
    const host = siteHost(site.address);
    const match = list.find((h) => h.host_id === site.address) ?? list.find((h) => h.ascii_host_url !== undefined && siteHost(h.ascii_host_url) === host);
    if (match === undefined) {
      throw new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.site`, `${this.name}: the account has no verified host ${host}`, { context: { driver: this.name, host } });
    }
    return `/user/${uid}/hosts/${encodeURIComponent(match.host_id)}`;
  }

  private async get<T>(schema: z.ZodType<T>, path: string, what: string, headers: Record<string, string>): Promise<T> {
    const res = await providerRequest(this.fetch, { area: SEARCH_CONSOLE_AREA, supplier: this.name, what, timeoutMs: this.config.timeoutMs, req: { url: `${this.config.endpoint}${path}`, headers } });
    return readProviderBody(schema, res.body, { area: SEARCH_CONSOLE_AREA, supplier: this.name, what });
  }
}

import { createSign } from 'node:crypto';
import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest, readProviderBody, statusSuffix } from '@launchwrighthq/kernel/fetch';
import {
  SEARCH_CONSOLE_AREA,
  SEARCH_CONSOLE_SPEC_VERSION,
  type SearchConsoleDriver,
  type SearchConsoleReport,
  type SearchConsoleRow,
  type SearchConsoleSite,
  type SearchConsoleWindow,
} from './contract.mts';

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
/** A token is dropped this long before Google says it ends. */
const EARLY_MS = 300_000;

/**
 * Config of the `google` driver. `rowLimit` is the page size of one `searchAnalytics.query` call;
 * Google answers 25 000 rows at most. `searchType` `web` leaves out image, video and Discover.
 */
export const googleSearchConsoleConfig = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).default('https://www.googleapis.com/webmasters/v3'),
  tokenUrl: z.url({ protocol: /^https$/ }).default('https://oauth2.googleapis.com/token'),
  timeoutMs: z.number().int().positive().default(60_000),
  rowLimit: z.number().int().min(1).max(25_000).default(25_000),
  searchType: z.enum(['web', 'image', 'video', 'news']).default('web'),
});
export type GoogleSearchConsoleConfig = z.infer<typeof googleSearchConsoleConfig>;

const serviceAccount = z.object({ client_email: z.string().min(1), private_key: z.string().min(1) });
const granted = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });
const analytics = z.object({
  rows: z.array(z.object({ keys: z.array(z.string()).min(2), clicks: z.number(), impressions: z.number(), position: z.number() })).default([]),
});

const base64url = (v: string | Buffer): string => Buffer.from(v).toString('base64url');

/** A refused assertion answers 400 `invalid_grant`: the credential, not the request, is wrong. */
const tokenStatus = (status: number): string => (status === 400 ? 'auth' : statusSuffix(status));

/**
 * Google Search Console with a service account: an RS256 assertion traded at the OAuth token
 * endpoint, then `searchAnalytics.query` by date and query or page, a page of `rowLimit` rows at a
 * time. The service account needs read access to the property in Search Console.
 */
export class GoogleSearchConsole extends BaseDriver implements SearchConsoleDriver {
  readonly maxDays = 480;
  readonly config: GoogleSearchConsoleConfig;
  private readonly fetch: ProviderFetch<string>;
  private readonly clock: Clock;
  /** Tokens by service account e-mail. A replica that lacks one trades its own. */
  private readonly tokens = new Map<string, { token: string; until: number }>();

  constructor(cfg: Record<string, unknown> = {}, deps: { fetch?: typeof fetch; clock?: Clock } = {}) {
    super('google', SEARCH_CONSOLE_SPEC_VERSION, ['queries', 'pages']);
    this.config = googleSearchConsoleConfig.parse(cfg);
    this.fetch = (deps.fetch ?? globalThis.fetch) as ProviderFetch<string>;
    this.clock = deps.clock ?? systemClock;
  }

  async read(report: SearchConsoleReport, site: SearchConsoleSite, window: SearchConsoleWindow): Promise<SearchConsoleRow[]> {
    const token = await this.token(site);
    const url = `${this.config.endpoint}/sites/${encodeURIComponent(site.address)}/searchAnalytics/query`;
    const out: SearchConsoleRow[] = [];
    for (let startRow = 0; ; startRow += this.config.rowLimit) {
      const res = await providerRequest(this.fetch, {
        area: SEARCH_CONSOLE_AREA,
        supplier: this.name,
        what: `${report} report`,
        timeoutMs: this.config.timeoutMs,
        req: {
          method: 'POST',
          url,
          headers: { authorization: `Bearer ${token}` },
          json: {
            startDate: window.from,
            endDate: window.to,
            dimensions: ['date', report === 'queries' ? 'query' : 'page'],
            type: this.config.searchType,
            rowLimit: this.config.rowLimit,
            startRow,
            dataState: 'all',
          },
        },
      });
      const rows = readProviderBody(analytics, res.body ?? {}, { area: SEARCH_CONSOLE_AREA, supplier: this.name, what: `${report} report` }).rows;
      for (const r of rows) {
        const [day, key] = r.keys as [string, string];
        if (key !== '') out.push({ day, key, clicks: r.clicks, impressions: r.impressions, position: r.position });
      }
      if (rows.length < this.config.rowLimit) return out;
    }
  }

  private async token(site: SearchConsoleSite): Promise<string> {
    const account = this.account(site);
    const held = this.tokens.get(account.client_email);
    if (held !== undefined && held.until > this.clock.now()) return held.token;
    const res = await providerRequest(this.fetch, {
      area: SEARCH_CONSOLE_AREA,
      supplier: this.name,
      what: 'token exchange',
      timeoutMs: this.config.timeoutMs,
      classify: tokenStatus,
      req: {
        method: 'POST',
        url: this.config.tokenUrl,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: GRANT, assertion: this.assertion(account) }).toString(),
      },
    });
    const answer = readProviderBody(granted, res.body, { area: SEARCH_CONSOLE_AREA, supplier: this.name, what: 'token' });
    this.tokens.set(account.client_email, { token: answer.access_token, until: this.clock.now() + answer.expires_in * 1000 - EARLY_MS });
    return answer.access_token;
  }

  private account(site: SearchConsoleSite): z.infer<typeof serviceAccount> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(site.credential);
    } catch (err) {
      // The SyntaxError quotes the text near the fault, a part of the key, so it is not the cause.
      if (!(err instanceof SyntaxError)) throw err;
      throw new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.credential`, `${this.name}: the credential of ${site.address} is not a service account key JSON`, { context: { driver: this.name } });
    }
    const account = serviceAccount.safeParse(parsed);
    if (!account.success) {
      throw new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.credential`, `${this.name}: the service account key of ${site.address} has no client_email or private_key`, { context: { driver: this.name } });
    }
    return account.data;
  }

  /** The signed assertion of the token exchange, valid one hour. */
  private assertion(account: z.infer<typeof serviceAccount>): string {
    const iat = Math.floor(this.clock.now() / 1000);
    const head = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: this.config.tokenUrl, iat, exp: iat + 3600 }));
    let signature: Buffer;
    try {
      signature = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(account.private_key.replace(/\\n/g, '\n'));
    } catch (cause) {
      throw new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.credential`, `${this.name}: the private_key of the service account key is not a PEM private key`, { cause, context: { driver: this.name } });
    }
    return `${head}.${claims}.${base64url(signature)}`;
  }
}

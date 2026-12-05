import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type ApiFetch, apiJson } from '../../services/http.mts';
import { checkLeaseOptions, LeaseBook, pickProxy } from '../../services/leases.mts';
import { numeric } from '../../services/numeric.mts';
import { defaultProbeFetch, type ProbeFetch, probeThrough } from '../../services/probe.mts';
import { probeKeys, type ProbeSettings, probeSettings } from '../../services/probe-settings.mts';
import {
  type Lease,
  type LeaseRequest,
  type ProbeResult,
  PROXY_SPEC_VERSION,
  ProxyEndpoint,
  ProxyFault,
  type ProxyProvider,
  type Replacement,
} from './contract.mts';

const COUNTRY = z.string().regex(/^[A-Za-z]{2}$/);

const MAX_PAGES = 100;

/** Config of the `webshare` driver (Webshare REST API). */
export const webshareConfig = z.object({
  /** The API key. It goes only into the `Authorization: Token <key>` header. */
  apiKey: z.string().min(1),
  /** The API root. The list is `<apiUrl>/v2/proxy/list/`, the replacement `<apiUrl>/v3/proxy/replace/`. */
  apiUrl: z.url().default('https://proxy.webshare.io/api'),
  /** The plan to read; without it Webshare uses the default plan. */
  planId: z.union([z.string().min(1), z.number().int()]).transform(String).optional(),
  /** Only proxies of these countries. */
  countries: z.array(COUNTRY).optional(),
  /** Webshare proxies answer HTTP and SOCKS5 on the same port. */
  scheme: z.enum(['http', 'socks5']).default('http'),
  pageSize: numeric(z.number().int().min(1).max(100).default(100)),
  /** How long a read list stays in memory. */
  inventoryTtlMs: numeric(z.number().int().min(0).default(300_000)),
  timeoutMs: numeric(z.number().int().min(1).default(30_000)),
  /** The most list pages that one read follows. */
  maxPages: numeric(z.number().int().min(1).default(MAX_PAGES)),
  ...probeKeys,
}).strict();
export type WebshareConfig = z.infer<typeof webshareConfig>;

const listItem = z.object({
  id: z.union([z.string().min(1), z.number()]).transform(String),
  username: z.string().min(1),
  password: z.string().min(1),
  proxy_address: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  valid: z.boolean(),
  country_code: z.string().nullish(),
});
const listPage = z.object({
  count: z.number().int().min(0),
  next: z.string().nullable(),
  results: z.array(listItem),
});
const replacement = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  state: z.string(),
  proxies_removed: z.number().nullable(),
  proxies_added: z.number().nullable(),
});


/**
 * Webshare static proxies (direct mode). `inventory()` reads every page of
 * `GET /v2/proxy/list/`; `lease()` picks from it; `replace()` sends `POST /v3/proxy/replace/`.
 * A probe expects the exit to be the listed proxy address.
 */
export class WebshareProxyProvider extends BaseDriver implements ProxyProvider {
  readonly config: WebshareConfig;
  readonly profile: string;
  private readonly fetch: ApiFetch;
  private readonly probeFetch: ProbeFetch;
  private readonly probing: ProbeSettings;
  private readonly now: () => Date;
  private readonly book: LeaseBook;
  private cache?: { at: number; proxies: ProxyEndpoint[] };

  constructor(cfg: Record<string, unknown>, deps: { profile?: string; fetch?: ApiFetch; probeFetch?: ProbeFetch; now?: () => Date } = {}) {
    super('webshare', PROXY_SPEC_VERSION, ['inventory', 'country', 'replace']);
    this.config = webshareConfig.parse(cfg);
    this.profile = deps.profile ?? this.name;
    this.fetch = deps.fetch ?? globalThis.fetch;
    this.probeFetch = deps.probeFetch ?? defaultProbeFetch;
    this.probing = probeSettings(this.config);
    this.now = deps.now ?? (() => systemClock.date());
    this.book = new LeaseBook(this.now);
  }

  get plan(): string | undefined {
    return this.config.planId;
  }

  private get root(): string {
    return this.config.apiUrl.replace(/\/+$/, '');
  }

  private get headers(): Record<string, string> {
    return { authorization: `Token ${this.config.apiKey}` };
  }

  /** The valid proxies of the plan. A read list is kept for `inventoryTtlMs`. */
  async inventory(): Promise<ProxyEndpoint[]> {
    const at = this.now().getTime();
    if (this.cache && at - this.cache.at < this.config.inventoryTtlMs) return [...this.cache.proxies];
    const proxies = await this.readList();
    this.cache = { at, proxies };
    return [...proxies];
  }

  /** Drops the kept list, so the next call reads it again. */
  invalidate(): void {
    delete this.cache;
  }

  private async readList(): Promise<ProxyEndpoint[]> {
    const first = new URL(`${this.root}/v2/proxy/list/`);
    first.searchParams.set('mode', 'direct');
    first.searchParams.set('page', '1');
    first.searchParams.set('page_size', String(this.config.pageSize));
    if (this.config.planId !== undefined) first.searchParams.set('plan_id', this.config.planId);
    if (this.config.countries?.length) first.searchParams.set('country_code__in', this.config.countries.map((c) => c.toUpperCase()).join(','));
    const out = new Map<string, ProxyEndpoint>();
    let url: string | null = first.toString();
    let count: number | undefined;
    let seen = 0;
    for (let page = 0; url !== null; page++) {
      const next: URL = new URL(url);
      if (page >= this.config.maxPages || next.origin !== first.origin || next.pathname !== first.pathname) {
        throw new ProxyFault('proxy.webshare.invalid', 'Webshare list paging left the list endpoint or passed 100 pages', 'TRANSIENT', {
          context: { page },
        });
      }
      const body = await apiJson(this.fetch, {
        provider: this.name,
        method: 'GET',
        url,
        headers: this.headers,
        timeoutMs: this.config.timeoutMs,
        secrets: [this.config.apiKey],
      });
      const parsed = listPage.safeParse(body);
      if (!parsed.success) {
        throw new ProxyFault('proxy.webshare.invalid', 'Webshare returned a proxy list of an unknown shape', 'TRANSIENT', {
          cause: parsed.error,
          context: { page: page + 1 },
        });
      }
      count ??= parsed.data.count;
      seen += parsed.data.results.length;
      for (const item of parsed.data.results) {
        if (!item.valid) continue;
        out.set(
          item.id,
          new ProxyEndpoint({
            id: item.id,
            profile: this.profile,
            driver: this.name,
            scheme: this.config.scheme,
            host: item.proxy_address,
            port: item.port,
            username: item.username,
            password: item.password,
            ...(item.country_code ? { country: item.country_code } : {}),
            exitIp: item.proxy_address,
          }),
        );
      }
      url = parsed.data.next;
    }
    if (seen !== count) {
      throw new ProxyFault('proxy.webshare.invalid', `Webshare listed ${seen} proxies but counted ${count}`, 'TRANSIENT');
    }
    return [...out.values()];
  }

  async lease(identity: string, opts: LeaseRequest): Promise<Lease> {
    const { sticky } = opts;
    const country = checkLeaseOptions(identity, opts);
    const held = sticky ? this.book.held(identity, opts) : undefined;
    if (held) return held;
    const proxy = pickProxy(this.name, await this.inventory(), identity, {
      ...opts,
      ...(country !== undefined ? { country } : {}),
      taken: this.book.takenBy(identity),
    });
    return this.book.hold(this.book.make(identity, proxy, { sticky }));
  }

  async release(lease: Lease): Promise<void> {
    this.book.drop(lease);
  }

  async probe(proxy: ProxyEndpoint): Promise<ProbeResult> {
    return probeThrough(proxy, {
      fetch: this.probeFetch,
      url: this.probing.urls,
      timeoutMs: this.probing.timeoutMs,
      rules: { refused: 'SESSION', tokens: this.probing.tokens },
      ipv4: this.probing.ipv4,
      ...(proxy.exitIp !== undefined ? { expectedExit: proxy.exitIp } : {}),
    });
  }

  /**
   * Asks Webshare to replace these proxies by address, with proxies of `country` or any proxies.
   * Webshare works on it in the background; `state` starts as `validating`. The kept list is dropped.
   */
  async replace(proxies: readonly ProxyEndpoint[], opts: { country?: string } = {}): Promise<Replacement> {
    if (proxies.length === 0) {
      throw new LaunchwrightError('proxy.webshare.replace.empty', 'replace() needs at least one proxy');
    }
    if (opts.country !== undefined && !COUNTRY.safeParse(opts.country).success) {
      throw new LaunchwrightError('proxy.country.invalid', `Country "${opts.country}" is not an ISO 3166-1 alpha-2 code`);
    }
    const url = new URL(`${this.root}/v3/proxy/replace/`);
    if (this.config.planId !== undefined) url.searchParams.set('plan_id', this.config.planId);
    const count = proxies.length;
    const body = await apiJson(this.fetch, {
      provider: this.name,
      method: 'POST',
      url: url.toString(),
      headers: this.headers,
      timeoutMs: this.config.timeoutMs,
      secrets: [this.config.apiKey],
      body: {
        to_replace: { type: 'ip_address', ip_addresses: proxies.map((p) => p.host), count },
        replace_with: [
          opts.country !== undefined ? { type: 'country', country_code: opts.country.toUpperCase(), count } : { type: 'any', count },
        ],
        dry_run: false,
      },
    });
    this.invalidate();
    const parsed = replacement.safeParse(body);
    if (!parsed.success) {
      throw new ProxyFault('proxy.webshare.invalid', 'Webshare returned a replacement of an unknown shape', 'TRANSIENT', { cause: parsed.error });
    }
    return { id: parsed.data.id, state: parsed.data.state, removed: parsed.data.proxies_removed, added: parsed.data.proxies_added };
  }
}

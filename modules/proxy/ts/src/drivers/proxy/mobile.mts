import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type ApiFetch, apiJson } from '../../services/http.mts';
import { checkLeaseOptions, LeaseBook } from '../../services/leases.mts';
import { numeric } from '../../services/numeric.mts';
import { classifyProbe } from '../../services/probe.mts';
import {
  faultOf,
  type Lease,
  type LeaseOptions,
  type ProbeResult,
  PROXY_SPEC_VERSION,
  ProxyEndpoint,
  ProxyFault,
  type ProxyProvider,
} from './contract.mts';

/** Config of the `mobile` driver: the control API of a mobile proxy daemon. */
export const mobileConfig = z
  .object({
    /** The base URL of the control API, for example `http://192.0.2.2:8080`. */
    url: z.url(),
    /** Sent as `Authorization: Bearer <token>` when set. */
    token: z.string().min(1).optional(),
    timeoutMs: numeric(z.number().int().min(1).default(10_000)),
  })
  .strict();
export type MobileConfig = z.infer<typeof mobileConfig>;

/** The endpoint that `GET /pick` and `POST /rotate` answer (README, "Mobile control API"). */
export const mobileEndpoint = z.object({
  id: z.string().min(1),
  scheme: z.enum(['http', 'https', 'socks5']),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  username: z.string().min(1).optional(),
  password: z.string().min(1).optional(),
  country: z.string().regex(/^[A-Za-z]{2}$/).optional(),
  exitIp: z.string().min(1).optional(),
});

/** The answer of `GET /status`. */
export const mobileStatus = z.object({
  id: z.string().min(1).optional(),
  state: z.enum(['up', 'rotating', 'down']),
  exitIp: z.string().min(1).optional(),
});

/**
 * A mobile proxy daemon (one or more 4G/5G modems) behind its HTTP control API:
 * `GET /pick`, `POST /rotate`, `GET /status`. A refused connection to the daemon is a PROVIDER
 * fault: the daemon is the whole provider.
 */
export class MobileProxyProvider extends BaseDriver implements ProxyProvider {
  readonly config: MobileConfig;
  readonly profile: string;
  private readonly fetch: ApiFetch;
  private readonly book: LeaseBook;

  constructor(cfg: Record<string, unknown>, deps: { profile?: string; fetch?: ApiFetch; now?: () => Date } = {}) {
    super('mobile', PROXY_SPEC_VERSION, ['country', 'rotate']);
    this.config = mobileConfig.parse(cfg);
    this.profile = deps.profile ?? this.name;
    this.fetch = deps.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.book = new LeaseBook(deps.now);
  }

  private async call(method: 'GET' | 'POST', path: string, query: Record<string, string> = {}, body?: unknown): Promise<unknown> {
    const url = new URL(`${this.config.url.replace(/\/+$/, '')}${path}`);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return apiJson(this.fetch, {
      provider: this.name,
      method,
      url: url.toString(),
      headers: this.config.token !== undefined ? { authorization: `Bearer ${this.config.token}` } : {},
      timeoutMs: this.config.timeoutMs,
      refused: 'PROVIDER',
      secrets: [this.config.token],
      ...(body !== undefined ? { body } : {}),
    });
  }

  private endpoint(body: unknown, path: string): ProxyEndpoint {
    const parsed = mobileEndpoint.safeParse(body);
    if (!parsed.success) {
      throw new ProxyFault('proxy.mobile.invalid', `The mobile daemon answered ${path} with an endpoint of an unknown shape`, 'TRANSIENT', {
        cause: parsed.error,
      });
    }
    const { country, exitIp, username, password, ...rest } = parsed.data;
    return new ProxyEndpoint({
      ...rest,
      profile: this.profile,
      driver: this.name,
      ...(username !== undefined ? { username } : {}),
      ...(password !== undefined ? { password } : {}),
      ...(country !== undefined ? { country } : {}),
      ...(exitIp !== undefined ? { exitIp } : {}),
    });
  }

  async inventory(): Promise<ProxyEndpoint[]> {
    return [];
  }

  async lease(identity: string, sticky: boolean, opts: LeaseOptions = {}): Promise<Lease> {
    const country = checkLeaseOptions(identity, opts);
    const held = sticky ? this.book.held(identity, opts) : undefined;
    if (held) return held;
    const query: Record<string, string> = { identity, sticky: sticky ? '1' : '0' };
    if (country !== undefined) query.country = country;
    if (opts.exclude?.length) query.exclude = opts.exclude.join(',');
    const proxy = this.endpoint(await this.call('GET', '/pick', query), '/pick');
    return this.book.hold(this.book.make(identity, sticky, proxy));
  }

  async release(lease: Lease): Promise<void> {
    this.book.drop(lease);
  }

  async probe(proxy: ProxyEndpoint): Promise<ProbeResult> {
    let body: unknown;
    try {
      body = await this.call('GET', '/status', { id: proxy.id });
    } catch (err) {
      return { ok: false, fault: faultOf(err), reason: err instanceof Error ? err.message : 'status failed' };
    }
    const parsed = mobileStatus.safeParse(body);
    if (!parsed.success) return { ok: false, fault: 'TRANSIENT', reason: 'status of an unknown shape' };
    const s = parsed.data;
    if (s.state === 'down') return { ok: false, fault: 'PROVIDER', reason: 'daemon reports down' };
    if (s.state === 'rotating') return { ok: false, fault: 'TRANSIENT', reason: 'daemon is rotating' };
    if (s.exitIp === undefined) return { ok: true };
    return classifyProbe({ kind: 'exit', ip: s.exitIp }, { refused: 'PROVIDER' }, proxy.exitIp);
  }

  /** `POST /rotate`: the same endpoint with a new carrier address. */
  async rotate(lease: Lease): Promise<Lease> {
    const proxy = this.endpoint(await this.call('POST', '/rotate', {}, { id: lease.proxy.id }), '/rotate');
    this.book.drop(lease);
    return this.book.hold({ ...lease, proxy });
  }
}

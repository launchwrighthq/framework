import { BaseDriver, z } from '@launchwrighthq/kernel';
import {
  type Lease,
  type LeaseRequest,
  type ProbeResult,
  PROXY_SPEC_VERSION,
  ProxyEndpoint,
  type ProxyProvider,
  type ProxyScheme,
} from '../drivers/proxy/contract.mts';
import { dialAddress, type DialResolve, systemResolve } from './dial.mts';
import { checkLeaseOptions, LeaseBook } from './leases.mts';
import { flag, numeric } from './numeric.mts';
import { defaultProbeFetch, type FaultTokens, type ProbeFetch, probeThrough } from './probe.mts';
import { type ProbeConfig, probeKeys, type ProbeSettings, probeSettings } from './probe-settings.mts';

/** A DNS host name or an IPv4 address. */
export const HOST = z.string().regex(/^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/);

/** Config keys that every gateway driver has. */
export const gatewayKeys = {
  scheme: z.enum(['http', 'socks5']).default('http'),
  /** The life of a sticky session in minutes. A lease ends 10 seconds earlier. */
  sessionTtlMinutes: numeric(z.number().int().min(1).max(1440).default(120)),
  /** The countries that the profile serves. Without it, every country. */
  countries: z.array(z.string().regex(/^[A-Za-z]{2}$/).transform((c) => c.toUpperCase())).min(1).optional(),
  /** True: each new lease dials the first global IPv4 address of the gateway host, not its name. */
  dialIpv4: flag(z.boolean().default(false)),
  ...probeKeys,
};

/** The dial facts of one gateway session. */
export interface GatewaySession {
  id: string;
  port: number;
  username: string;
  password: string;
}

export interface GatewayDeps {
  /** The profile name. Default: the driver kind. */
  profile?: string;
  probeFetch?: ProbeFetch;
  now?: () => Date;
  /** Resolves the gateway host for `dialIpv4`. Default: the system resolver. */
  resolve?: DialResolve;
}

/**
 * A provider that sells sessions on one gateway host, with the session in the credentials.
 * It has no inventory. A sticky lease is one session for `sessionTtlMinutes`; a rotating
 * lease leaves from a new address per connection. A refused connection to the gateway is a
 * PROVIDER fault. With `dialIpv4`, a new lease holds the first global IPv4 address of the gateway
 * in `host`, and a held lease keeps its address until it ends.
 */
export abstract class GatewayProxyProvider extends BaseDriver implements ProxyProvider {
  readonly profile: string;
  readonly countries?: readonly string[];
  protected readonly book: LeaseBook;
  private readonly probeFetch: ProbeFetch;
  private readonly resolve: DialResolve;
  private readonly probing: ProbeSettings;

  /** `faultTokens` is the default of the driver, which the `faultTokens` key replaces. */
  protected constructor(
    name: string,
    protected readonly gateway: ProbeConfig & {
      host: string;
      scheme: ProxyScheme;
      sessionTtlMinutes: number;
      countries?: string[] | undefined;
      dialIpv4: boolean;
    },
    deps: GatewayDeps,
    faultTokens: FaultTokens = {},
  ) {
    super(name, PROXY_SPEC_VERSION, ['country']);
    this.profile = deps.profile ?? name;
    if (gateway.countries !== undefined) this.countries = gateway.countries;
    this.book = new LeaseBook(deps.now);
    this.probeFetch = deps.probeFetch ?? defaultProbeFetch;
    this.resolve = deps.resolve ?? systemResolve;
    this.probing = probeSettings(gateway, faultTokens);
  }

  /** The session of a new lease. `taken` holds the proxy ids of the other held leases. */
  protected abstract session(sticky: boolean, country: string | undefined, taken: ReadonlySet<string>): GatewaySession;

  async inventory(): Promise<ProxyEndpoint[]> {
    return [];
  }

  async lease(identity: string, opts: LeaseRequest): Promise<Lease> {
    const { sticky } = opts;
    const country = checkLeaseOptions(identity, opts);
    const held = sticky ? this.book.held(identity, opts) : undefined;
    if (held) return held;
    const s = this.session(sticky, country, new Set([...this.book.takenBy(identity), ...(opts.exclude ?? [])]));
    const host = this.gateway.dialIpv4 ? await dialAddress(this.gateway.host, this.resolve) : this.gateway.host;
    const proxy = new ProxyEndpoint({
      id: s.id,
      profile: this.profile,
      driver: this.name,
      scheme: this.gateway.scheme,
      host,
      port: s.port,
      username: s.username,
      password: s.password,
      ...(country !== undefined ? { country } : {}),
    });
    const ttlMs = sticky ? this.gateway.sessionTtlMinutes * 60_000 - 10_000 : undefined;
    return this.book.hold(this.book.make(identity, proxy, { sticky, ...(ttlMs !== undefined ? { ttlMs } : {}) }));
  }

  async release(lease: Lease): Promise<void> {
    this.book.drop(lease);
  }

  async probe(proxy: ProxyEndpoint): Promise<ProbeResult> {
    return probeThrough(proxy, {
      fetch: this.probeFetch,
      url: this.probing.urls,
      timeoutMs: this.probing.timeoutMs,
      rules: { refused: 'PROVIDER', tokens: this.probing.tokens },
      ipv4: this.probing.ipv4,
      ...(proxy.exitIp !== undefined ? { expectedExit: proxy.exitIp } : {}),
    });
  }
}

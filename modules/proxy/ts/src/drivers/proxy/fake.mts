import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkLeaseOptions, LeaseBook, pickProxy } from '../../services/leases.mts';
import { numeric } from '../../services/numeric.mts';
import {
  type Lease,
  type LeaseRequest,
  type ProbeResult,
  PROXY_SPEC_VERSION,
  ProxyEndpoint,
  type ProxyFault,
  type ProxyProvider,
  type Replacement,
} from './contract.mts';

/** Config of the `fake` driver. */
export const fakeConfig = z.object({
  /** The number of proxies in the inventory. */
  count: numeric(z.number().int().min(1).max(250).default(3)),
  /** The countries of the proxies, in turn. */
  countries: z.array(z.string().regex(/^[A-Za-z]{2}$/)).min(1).default(['US', 'DE']),
}).strict();
export type FakeConfig = z.infer<typeof fakeConfig>;

/**
 * An in-memory provider for tests, with every capability. Proxy `fake-<n>` is
 * `http://user-<n>:pass-<n>@203.0.113.<n>:8000`; its probe shows the exit `203.0.113.<n>`.
 * `setProbe()` and `failLeases()` script failures.
 */
export class FakeProxyProvider extends BaseDriver implements ProxyProvider {
  readonly config: FakeConfig;
  readonly profile: string;
  proxies: ProxyEndpoint[];
  /** Every call, for example `lease session-1` or `probe fake-1`. */
  readonly calls: string[] = [];
  private readonly book: LeaseBook;
  private readonly probes = new Map<string, ProbeResult>();
  private allProbes?: ProbeResult;
  private leaseFault?: ProxyFault;
  private next: number;

  constructor(cfg: Record<string, unknown> = {}, deps: { profile?: string; now?: () => Date } = {}) {
    const config = fakeConfig.parse(cfg);
    super('fake', PROXY_SPEC_VERSION, ['inventory', 'country', 'rotate', 'replace']);
    this.config = config;
    this.profile = deps.profile ?? this.name;
    this.book = new LeaseBook(deps.now);
    this.proxies = [];
    for (let n = 1; n <= this.config.count; n++) this.proxies.push(this.make(n));
    this.next = this.config.count + 1;
  }

  /** The probe result of one proxy id, or of every proxy when `id` is undefined. `null` clears it. */
  setProbe(id: string | undefined, result: ProbeResult | null): void {
    if (id === undefined) {
      if (result === null) delete this.allProbes;
      else this.allProbes = result;
    } else if (result === null) this.probes.delete(id);
    else this.probes.set(id, result);
  }

  /** Every `lease()` throws this fault until `failLeases(null)`. */
  failLeases(fault: ProxyFault | null): void {
    if (fault === null) delete this.leaseFault;
    else this.leaseFault = fault;
  }

  async inventory(): Promise<ProxyEndpoint[]> {
    this.calls.push('inventory');
    return [...this.proxies];
  }

  async lease(identity: string, opts: LeaseRequest): Promise<Lease> {
    const { sticky } = opts;
    this.calls.push(`lease ${identity}`);
    checkLeaseOptions(identity, opts);
    if (this.leaseFault) throw this.leaseFault;
    const held = sticky ? this.book.held(identity, opts) : undefined;
    if (held) return held;
    const proxy = pickProxy(this.name, this.proxies, identity, { ...opts, taken: this.book.takenBy(identity) });
    return this.book.hold(this.book.make(identity, proxy, { sticky }));
  }

  async release(lease: Lease): Promise<void> {
    this.calls.push(`release ${lease.identity}`);
    this.book.drop(lease);
  }

  async probe(proxy: ProxyEndpoint): Promise<ProbeResult> {
    this.calls.push(`probe ${proxy.id}`);
    const scripted = this.probes.get(proxy.id) ?? this.allProbes;
    if (scripted) return { ...scripted };
    return { ok: true, exitIp: proxy.exitIp ?? proxy.host };
  }

  async rotate(lease: Lease): Promise<Lease> {
    this.calls.push(`rotate ${lease.identity}`);
    const n = this.next++;
    const proxy = lease.proxy.with({ exitIp: `198.51.100.${n % 250}` });
    this.book.drop(lease);
    return this.book.hold({ ...lease, proxy });
  }

  async replace(proxies: readonly ProxyEndpoint[]): Promise<Replacement> {
    this.calls.push(`replace ${proxies.map((p) => p.id).join(',')}`);
    const ids = new Set(proxies.map((p) => p.id));
    const before = this.proxies.length;
    this.proxies = this.proxies.filter((p) => !ids.has(p.id));
    const removed = before - this.proxies.length;
    for (let i = 0; i < removed; i++) this.proxies.push(this.make(this.next++));
    return { id: `fake-replace-${this.next}`, state: 'completed', removed, added: removed };
  }

  private make(n: number): ProxyEndpoint {
    const countries = this.config.countries;
    return new ProxyEndpoint({
      id: `fake-${n}`,
      profile: this.profile,
      driver: this.name,
      scheme: 'http',
      host: `203.0.113.${n % 250}`,
      port: 8000,
      username: `user-${n}`,
      password: `pass-${n}`,
      country: countries[(n - 1) % countries.length] as string,
      exitIp: `203.0.113.${n % 250}`,
    });
  }
}

import { BaseDriver, z } from '@launchwrighthq/kernel';
import { DOMAINS_SPEC_VERSION, type DomainReading, type DomainsDriver, type DomainSetup, type DomainSubject, domainsError } from './contract.mts';

export const fakeDomainsConfig = z.strictObject({
  /** The name that a partner CNAME points at. Null: partner hostnames are off. */
  cnameTarget: z.string().min(1).nullable().default('cname.domains.test'),
  nameServers: z.array(z.string().min(1)).default(['ns1.domains.test', 'ns2.domains.test']),
});
export type FakeDomainsConfig = z.infer<typeof fakeDomainsConfig>;

/** The steps of each kind: each `advance` call moves the hostname one step, then stays live. */
const CNAME_STEPS: ReadonlyArray<Pick<DomainReading, 'state' | 'verification' | 'tls'>> = [
  { state: 'pending_cname', verification: 'pending', tls: 'none' },
  { state: 'pending_cert', verification: 'active', tls: 'pending' },
  { state: 'live', verification: 'active', tls: 'active' },
];
const ZONE_STEPS: ReadonlyArray<Pick<DomainReading, 'state' | 'verification' | 'tls'>> = [
  { state: 'pending_zone', verification: 'pending', tls: 'none' },
  { state: 'live', verification: 'active', tls: 'active' },
];

/**
 * The fake domains provider: each `advance` of a hostname moves it one step. Helpers for tests:
 * `fail(hostname, reason)` makes its calls reject until `recover(hostname)`, `waiting(hostname, reason)`
 * gives a pending reading with that error, `hold()` stops the next `advance`, `calls` records each
 * call, and `held` lists the hostnames that the provider holds now.
 */
export class FakeDomainsDriver extends BaseDriver implements DomainsDriver {
  private readonly cfg: FakeDomainsConfig;
  private readonly steps = new Map<string, number>();
  private readonly failing = new Map<string, string>();
  private readonly notes = new Map<string, string>();
  private gate: { enter: () => void; wait: Promise<void> } | undefined;
  readonly calls: Array<{ op: 'setup' | 'advance' | 'release'; hostname?: string }> = [];

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', DOMAINS_SPEC_VERSION, ['zone']);
    this.cfg = fakeDomainsConfig.parse(cfg);
  }

  get held(): string[] {
    return [...this.steps.keys()].sort();
  }

  fail(hostname: string, reason: string): this {
    this.failing.set(hostname, reason);
    return this;
  }

  recover(hostname: string): this {
    this.failing.delete(hostname);
    return this;
  }

  /** The next readings of `hostname` carry `reason` as the provider's error while it waits. */
  waiting(hostname: string, reason: string | null): this {
    if (reason === null) this.notes.delete(hostname);
    else this.notes.set(hostname, reason);
    return this;
  }

  /** Makes the next `advance` wait until `release()`. `entered` resolves when that call starts. */
  hold(): { entered: Promise<void>; release: () => void } {
    let enter: () => void = () => undefined;
    let release: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => (enter = resolve));
    const wait = new Promise<void>((resolve) => (release = resolve));
    this.gate = { enter, wait };
    return { entered, release };
  }

  setup(): Promise<DomainSetup> {
    this.calls.push({ op: 'setup' });
    const target = this.cfg.cnameTarget;
    return Promise.resolve({ enabled: target !== null, cnameTarget: target, reason: target === null ? 'not_configured' : null });
  }

  async advance(domain: DomainSubject): Promise<DomainReading> {
    this.calls.push({ op: 'advance', hostname: domain.hostname });
    const gate = this.gate;
    this.gate = undefined;
    if (gate) {
      gate.enter();
      await gate.wait;
    }
    const reason = this.failing.get(domain.hostname);
    if (reason !== undefined) throw domainsError('fake', reason, { hostname: domain.hostname });
    const steps = domain.kind === 'zone' ? ZONE_STEPS : CNAME_STEPS;
    const at = Math.min((this.steps.get(domain.hostname) ?? -1) + 1, steps.length - 1);
    this.steps.set(domain.hostname, at);
    const step = steps[at] as (typeof steps)[number];
    const live = step.state === 'live';
    return {
      ...step,
      nameServers: domain.kind === 'zone' && !live ? [...this.cfg.nameServers] : [],
      refs: { ...domain.refs, [domain.kind === 'zone' ? 'zoneId' : 'hostnameId']: `fake-${domain.hostname}` },
      error: live ? null : (this.notes.get(domain.hostname) ?? null),
    };
  }

  release(domain: DomainSubject): Promise<void> {
    this.calls.push({ op: 'release', hostname: domain.hostname });
    const reason = this.failing.get(domain.hostname);
    if (reason !== undefined) return Promise.reject(domainsError('fake', reason, { hostname: domain.hostname }));
    this.steps.delete(domain.hostname);
    return Promise.resolve();
  }
}

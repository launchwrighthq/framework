import { BaseDriver, z } from '@launchwrighthq/kernel';
import { normalizeHost } from '../../services/names.mts';
import { RESOLVER_SPEC_VERSION, type ResolveInput, type TenantHint, type TenantResolver } from './contract.mts';

const hint = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('id'), id: z.string() }),
  z.strictObject({ by: z.literal('slug'), slug: z.string() }),
  z.strictObject({ by: z.literal('host'), host: z.string() }),
]);

export const fakeConfig = z.strictObject({
  /** The hint for each request host. Any other host gives null. */
  hosts: z.record(z.string(), hint).default({}),
});

/** A resolver for tests: a fixed hint per request host. It records each request URL. */
export class FakeTenantResolver extends BaseDriver implements TenantResolver {
  private readonly hosts = new Map<string, TenantHint>();
  /** The URLs that `resolve()` was called with, in call order. */
  readonly seen: string[] = [];

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', RESOLVER_SPEC_VERSION, []);
    for (const [host, h] of Object.entries(fakeConfig.parse(cfg).hosts)) this.hosts.set(normalizeHost(host), h);
  }

  resolve({ req }: ResolveInput): TenantHint | null {
    this.seen.push(req.url);
    const h = this.hosts.get(normalizeHost(new URL(req.url).hostname));
    return h ? { ...h } : null;
  }
}

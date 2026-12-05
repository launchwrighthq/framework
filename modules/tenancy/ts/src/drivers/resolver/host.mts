import { BaseDriver, z } from '@launchwrighthq/kernel';
import { isHostname, isUnder, normalizeHost, TENANT_SLUG } from '../../services/names.mts';
import { RESOLVER_SPEC_VERSION, type ResolveInput, type TenantHint, type TenantResolver } from './contract.mts';

const hostname = z
  .string()
  .transform(normalizeHost)
  .refine(isHostname, 'is not a hostname such as "example.com"');

export const hostConfig = z.strictObject({
  /** The domains of the project. `<slug>.<base>` names a tenant; the base itself names none. */
  baseDomains: z.array(hostname).default([]),
  /** Subdomains of a base that name no tenant. */
  reserved: z.array(z.string()).default(['www']),
  /** False: a host outside the bases names no tenant, so custom domains are off. */
  customDomains: z.boolean().default(true),
});

/**
 * Reads the tenant from the request host: `input.host` (the trusted forwarded host of `http`),
 * else the host of the request URL.
 * - `<slug>.<base>`: the slug. `<base>`, a reserved subdomain or a deeper subdomain: null.
 * - Any other hostname: a custom domain hint, when `customDomains` is true.
 * - An IP address or a single label such as `localhost`: null.
 */
export class HostTenantResolver extends BaseDriver implements TenantResolver {
  private readonly cfg: z.infer<typeof hostConfig>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('host', RESOLVER_SPEC_VERSION, []);
    this.cfg = hostConfig.parse(cfg);
  }

  resolve({ req, host: requestHost }: ResolveInput): TenantHint | null {
    const host = normalizeHost(requestHost ?? new URL(req.url).hostname);
    if (!isHostname(host)) return null;
    for (const base of this.cfg.baseDomains) {
      if (!isUnder(host, base)) continue;
      if (host === base) return null;
      const sub = host.slice(0, -(base.length + 1));
      if (sub.includes('.') || this.cfg.reserved.includes(sub) || !TENANT_SLUG.test(sub)) return null;
      return { by: 'slug', slug: sub };
    }
    return this.cfg.customDomains ? { by: 'host', host } : null;
  }
}

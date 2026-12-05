import { BaseDriver, z } from '@launchwrighthq/kernel';
import { TENANT_SLUG, UUID } from '../../services/names.mts';
import { RESOLVER_SPEC_VERSION, type ResolveInput, type TenantHint, type TenantResolver } from './contract.mts';

export const headerConfig = z.strictObject({
  /** The header that names the tenant: a tenant id or a slug. */
  name: z
    .string()
    .regex(/^[A-Za-z0-9-]+$/, 'is not a header name')
    .default('x-tenant'),
});

/**
 * Reads the tenant from a header, `X-Tenant` by default. Only a trusted caller may name the
 * tenant this way: for any other caller the resolver gives null, so the header has no effect.
 * A value that is not a UUID or a slug gives null.
 */
export class HeaderTenantResolver extends BaseDriver implements TenantResolver {
  private readonly cfg: z.infer<typeof headerConfig>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('header', RESOLVER_SPEC_VERSION, []);
    this.cfg = headerConfig.parse(cfg);
  }

  resolve({ req, trusted }: ResolveInput): TenantHint | null {
    if (!trusted) return null;
    const value = req.headers.get(this.cfg.name)?.trim().toLowerCase();
    if (!value) return null;
    if (UUID.test(value)) return { by: 'id', id: value };
    if (TENANT_SLUG.test(value)) return { by: 'slug', slug: value };
    return null;
  }
}

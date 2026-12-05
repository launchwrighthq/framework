import { BaseDriver, z } from '@launchwrighthq/kernel';
import { TENANT_SLUG } from '../../services/names.mts';
import { RESOLVER_SPEC_VERSION, type ResolveInput, type TenantHint, type TenantResolver } from './contract.mts';

export const pathConfig = z.strictObject({
  /** The path before the slug: `/t` reads `/t/<slug>/...`. */
  prefix: z
    .string()
    .regex(/^(\/[a-z0-9_-]+)+$/, 'is not a path prefix such as "/t"')
    .default('/t'),
});

/** Reads the tenant from the path: `/t/<slug>` or `/t/<slug>/...`. Any other path gives null. */
export class PathTenantResolver extends BaseDriver implements TenantResolver {
  private readonly cfg: z.infer<typeof pathConfig>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('path', RESOLVER_SPEC_VERSION, []);
    this.cfg = pathConfig.parse(cfg);
  }

  resolve({ req }: ResolveInput): TenantHint | null {
    const path = new URL(req.url).pathname;
    const start = `${this.cfg.prefix}/`;
    if (!path.startsWith(start)) return null;
    const slug = path.slice(start.length).split('/')[0] ?? '';
    return TENANT_SLUG.test(slug) ? { by: 'slug', slug } : null;
  }
}

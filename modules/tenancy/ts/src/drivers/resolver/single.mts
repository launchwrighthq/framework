import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { UUID } from '../../services/names.mts';
import { RESOLVER_SPEC_VERSION, type TenantHint, type TenantResolver } from './contract.mts';

export const singleConfig = z.strictObject({
  /** The tenant of every request. */
  tenantId: z.string().regex(UUID, 'is not a UUID').default(DEFAULT_TENANT_ID),
});

/** Gives one tenant for every request: the default tenant, or config `tenantId`. Put it last. */
export class SingleTenantResolver extends BaseDriver implements TenantResolver {
  private readonly hint: TenantHint;

  constructor(cfg: Record<string, unknown> = {}) {
    super('single', RESOLVER_SPEC_VERSION, []);
    this.hint = { by: 'id', id: singleConfig.parse(cfg).tenantId.toLowerCase() };
  }

  resolve(): TenantHint | null {
    return { ...this.hint };
  }
}

// The tenant of a request or a job of one app.
import type { Container } from '@launchwrighthq/kernel';
import { DEFAULT_TENANT, TENANT_SCOPE } from '../tokens.mts';
import { tenantScope } from './tenant.mts';
import { bindTenant, runInTenantFrame } from './tenant-context.mts';

/**
 * Makes `tenantId` the tenant of the request or the job of `container`: the ambient tenant of the
 * queries, and `TENANT_SCOPE` for code that reads the container. It needs an open tenant frame.
 * Another tenant in that frame throws `db.tenant.rebound`, and the container then stays as it is.
 */
export function bindRequestTenant(container: Container, tenantId: string): void {
  bindTenant(tenantId);
  container.instance(TENANT_SCOPE, tenantScope(tenantId));
}

/**
 * `runInTenantFrame(fn)` for a request or a job of the app of `container`. Until `bindTenant`, the
 * tenant is the default one of that app, so two apps in one process each keep their own setting.
 */
export function runInAppFrame<T>(container: Pick<Container, 'getOr'>, fn: () => T): T {
  return runInTenantFrame(fn, container.getOr(DEFAULT_TENANT, undefined));
}

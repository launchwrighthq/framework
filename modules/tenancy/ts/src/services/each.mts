// Work in the tenants of the booted app, for a job, a schedule or a command that has no request.
import { asTenant } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { TenantRow } from '../schema.mts';
import type { TenantService } from './tenants.mts';

/** The tenant services of the booted apps, the latest last. Two apps in one process each bind their own. */
const bound: TenantService[] = [];

/** Makes `service` the one that `forEachTenant` and `asTenantSlug` use. The tenancy provider calls it at boot. */
export function bindTenants(service: TenantService): void {
  releaseTenants(service);
  bound.push(service);
}

/** Unbinds `service`. The one bound before it is in use again. The tenancy provider calls it at shutdown. */
export function releaseTenants(service: TenantService): void {
  const at = bound.indexOf(service);
  if (at >= 0) bound.splice(at, 1);
}

function current(): TenantService {
  const latest = bound.at(-1);
  if (latest === undefined) throw new LaunchwrightError('tenancy.unbound', 'No tenants are bound. Add tenancyProvider to the app and boot it first.');
  return latest;
}

/**
 * Runs `fn` once per active tenant, by slug, one after the other, with that tenant as the ambient
 * tenant. An error of `fn` stops the loop and reaches the caller as it is.
 */
export async function forEachTenant(fn: (tenant: TenantRow) => PromiseLike<void> | void): Promise<void> {
  for (const tenant of await current().active()) await asTenant(tenant.id, () => fn(tenant));
}

/**
 * Runs `fn` as the tenant with `slug`, active or suspended, for a command that takes the slug of a
 * tenant. Throws `tenancy.tenant.unknown` for a slug that no tenant has. `tenants` is the service of
 * an app that did not boot, such as the app of a command that only registers it.
 */
export async function asTenantSlug<T>(slug: string, fn: (tenant: TenantRow) => PromiseLike<T> | T, tenants: TenantService = current()): Promise<T> {
  const tenant = await tenants.bySlug(slug);
  if (tenant === undefined) throw new LaunchwrightError('tenancy.tenant.unknown', `No tenant with the slug "${slug}".`, { context: { slug } });
  return asTenant(tenant.id, () => fn(tenant));
}

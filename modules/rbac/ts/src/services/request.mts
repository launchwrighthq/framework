// The roles and leaves of the actor of one request, read once and kept in the request variables.
// A later revoke shows from the next request on: the cache lives only as long as the request.
import { TENANT_SCOPE } from '@launchwrighthq/db';
import { LaunchwrightError, type Token } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '../tokens.mts';
import type { Actor, Grants } from './rbac.mts';
import { assertKnown } from './registry.mts';

/**
 * The part of a request context that the cache reads. It is structural, so `rbac` does not import
 * `http`: an http context with `vars` and `container` fits.
 */
export interface GrantScope {
  readonly vars: Map<string, unknown>;
  container: { get<T>(t: Token<T>): T };
}

/**
 * The tenant that the host of the request bound, or undefined when none applies: no tenant is known,
 * or the app has no tenant scope. A guard compares it with the tenant of the caller.
 */
export function requestTenant(ctx: Pick<GrantScope, 'container'>): string | undefined {
  try {
    return ctx.container.get(TENANT_SCOPE).tenantId;
  } catch (err) {
    if (err instanceof LaunchwrightError && (err.code === 'db.tenant.missing' || err.code === 'kernel.unbound')) return undefined;
    throw err;
  }
}

const KEY = 'rbac.grants';

/**
 * The roles and leaves of `actor` in `tenantId` (default: the actor's tenant). The first call of a
 * request reads them with one query (`RbacService.grantsOf`). Each later call of the same request
 * gets the same promise. A system actor holds every leaf and no role. A failed read is not kept.
 */
export function requestGrants(ctx: GrantScope, actor: Actor, tenantId: string | undefined = actor.tenantId): Promise<Grants> {
  const key = `${KEY}:${actor.via === 'system' ? 'system' : actor.userId}:${tenantId ?? ''}`;
  const held = ctx.vars.get(key) as Promise<Grants> | undefined;
  if (held !== undefined) return held;
  const read =
    actor.via === 'system'
      ? Promise.resolve<Grants>({ roles: [], permissions: new Set(ctx.container.get(PERMISSIONS).all()) })
      : ctx.container.get(RBAC).grantsOf(actor.userId, tenantId);
  const kept = read.catch((err: unknown) => {
    ctx.vars.delete(key);
    throw err;
  });
  ctx.vars.set(key, kept);
  return kept;
}

/** True when `actor` holds `p` in the actor's tenant. Throws `rbac.permission.unknown` for an unknown leaf. */
export async function canInRequest(ctx: GrantScope, actor: Actor, p: string): Promise<boolean> {
  assertKnown(ctx.container.get(PERMISSIONS), [p]);
  return (await requestGrants(ctx, actor)).permissions.has(p);
}

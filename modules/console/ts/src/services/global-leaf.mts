// The check for data that every tenant shares: a leaf counts only through a global role.
import { rbacActor } from '@launchwrighthq/api';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { RBAC } from '@launchwrighthq/rbac';

/** True when the actor holds `leaf` through a global role, or is a system actor. */
export async function holdsGlobally(ctx: RequestContext, leaf: string): Promise<boolean> {
  const actor = rbacActor(ctx);
  return actor.via === 'system' || (await ctx.get(RBAC).permissionsOf(actor.userId)).has(leaf);
}

/** Refuses an actor that holds `leaf` only through a role of one tenant: 403 `<leaf>.global`. */
export async function requireGlobalLeaf(ctx: RequestContext, leaf: string, what: string): Promise<void> {
  if (await holdsGlobally(ctx, leaf)) return;
  throw new HttpError(403, `${leaf}.global`, `${what} serves every tenant, so it needs ${leaf} in a global role`);
}

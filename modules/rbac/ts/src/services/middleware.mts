// `requirePermission`: the permission gate of an http route group.
import { LaunchwrightError, type Token } from '@launchwrighthq/kernel';
import { RBAC } from '../tokens.mts';
import type { Actor, RbacService } from './rbac.mts';
import { LEAF } from './registry.mts';
import { canInRequest } from './request.mts';

/**
 * The part of a request context that the gate reads. It is structural, so `rbac` does not import
 * `http`: an http context with `actor`, `container` and `vars` fits.
 */
export interface PermissionContext {
  /** The signed-in actor. Absent: the request is not signed in. */
  actor?: Actor | undefined;
  /** The request scope. The gate gets `RBAC` from it. */
  container: { get<T>(t: Token<T>): T };
  /** The request variables. With them, the gate reads the leaves of the actor once per request (`requestGrants`). */
  vars?: Map<string, unknown>;
}

/** A middleware of an http route group. */
export type Middleware<C extends PermissionContext = PermissionContext> = (ctx: C, next: () => Promise<Response>) => Promise<Response>;

/**
 * A middleware that runs `next` only when the actor holds `p` in the actor's tenant.
 * No actor: `401 { error: 'unauthenticated' }`. Leaf not held: `403 { error: 'forbidden', permission }`.
 * Throws `rbac.permission.malformed` at once for a malformed leaf, and `rbac.permission.unknown`
 * at the first request when the registry does not know `p`.
 */
export function requirePermission(p: string): Middleware {
  if (!LEAF.test(p)) {
    throw new LaunchwrightError('rbac.permission.malformed', `requirePermission("${p}"): a leaf is "area.verb".`, { context: { permission: p } });
  }
  return async (ctx, next) => {
    if (!ctx.actor) return Response.json({ error: 'unauthenticated' }, { status: 401 });
    if (!(await holds(ctx, ctx.actor, p))) return Response.json({ error: 'forbidden', permission: p }, { status: 403 });
    return next();
  };
}

function holds(ctx: PermissionContext, actor: Actor, p: string): Promise<boolean> {
  if (ctx.vars !== undefined) return canInRequest({ vars: ctx.vars, container: ctx.container }, actor, p);
  const rbac: RbacService = ctx.container.get(RBAC);
  return rbac.can(actor, p);
}

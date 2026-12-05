// The llm tables hold the data of every tenant (`llm_calls`) or of none (`llm_prices`, `llm_prompts`).
// A leaf from a global role, or a system actor, reaches all of it.
import { rbacActor } from '@launchwrighthq/api';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { RBAC } from '@launchwrighthq/rbac';

/** True when the actor holds `leaf` through a global role, or is a system actor. */
export async function holdsGlobally(ctx: RequestContext, leaf: string): Promise<boolean> {
  const actor = rbacActor(ctx);
  return actor.via === 'system' || (await ctx.get(RBAC).permissionsOf(actor.userId)).has(leaf);
}

/**
 * Refuses an actor that holds `leaf` only through a role of one tenant: 403 `<area>.global`, for
 * example `llm.prices.global` for `llm.prices.read`. The shared tables are platform data.
 */
export async function requireGlobal(ctx: RequestContext, leaf: string, what: string): Promise<void> {
  if (await holdsGlobally(ctx, leaf)) return;
  const area = leaf.slice(0, leaf.lastIndexOf('.'));
  throw new HttpError(403, `${area}.global`, `${what} is shared by every tenant: ${leaf} must come from a global role`);
}

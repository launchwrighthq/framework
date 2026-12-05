// The actor of an API call, as the http, rbac and audit modules see it.
import { ACTOR_VIAS, type Actor, type ActorVia, LaunchwrightError } from '@launchwrighthq/kernel';
import { HttpError, type RequestContext } from '@launchwrighthq/http';

/**
 * The actor that the api-key guard and the MCP server set on `ctx.actor`. It fits `Actor` of
 * `http` (`id`) and `Actor` of the kernel (`userId`, `tenantId`, `via`, `scopes`).
 */
export interface ApiActor {
  readonly id: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly via: ActorVia;
  /** The leaves the key or token may use. Absent: every leaf of the user. */
  readonly scopes?: readonly string[];
  /** `scopes` through `api.scopes.aliases`: the leaves that a forward route signs for an API key. */
  readonly scopeLeaves?: readonly string[];
  /** The API key id, when a key authenticated the call. */
  readonly keyId?: string;
  /** The OAuth client id, when an OAuth token authenticated the call. */
  readonly clientId?: string;
  readonly [key: string]: unknown;
}

/**
 * The kernel `Actor` form of `ctx.actor`, without the scopes. No actor: 401 `api.auth.required`.
 * An actor without a user id or a tenant id is a server fault: `api.actor.invalid`.
 */
export function rbacActor(ctx: RequestContext): Actor {
  const a = ctx.actor as Record<string, unknown> | undefined;
  if (a === undefined) throw new HttpError(401, 'api.auth.required', 'Sign in or send an API key', { headers: { 'www-authenticate': 'Bearer' } });
  const userId = typeof a.userId === 'string' ? a.userId : a.id;
  if (typeof userId !== 'string' || typeof a.tenantId !== 'string') {
    throw new LaunchwrightError('api.actor.invalid', 'ctx.actor needs a string userId (or id) and a string tenantId. The auth guard sets them.');
  }
  const via = ACTOR_VIAS.find((v) => v === a.via);
  const impersonatorId = typeof a.impersonatorId === 'string' ? a.impersonatorId : undefined;
  return { userId, tenantId: a.tenantId, ...(via ? { via } : {}), ...(impersonatorId ? { impersonatorId } : {}) };
}

/** The scopes of `ctx.actor`, or undefined when the actor is not narrowed. */
export function actorScopes(ctx: RequestContext): readonly string[] | undefined {
  const scopes = (ctx.actor as { scopes?: unknown } | undefined)?.scopes;
  return Array.isArray(scopes) ? (scopes as string[]) : undefined;
}

/** The key of the caller's rate buckets and idempotency rows: the key, the client, the user or the address. */
export function callerKey(ctx: RequestContext): string {
  const a = ctx.actor as Record<string, unknown> | undefined;
  if (a === undefined) return `ip:${ctx.ip ?? ctx.remoteAddr ?? 'unknown'}`;
  if (typeof a.keyId === 'string') return `key:${a.keyId}`;
  if (typeof a.clientId === 'string') return `client:${a.clientId}:${String(a.userId ?? a.id)}`;
  return `user:${String(a.userId ?? a.id)}`;
}

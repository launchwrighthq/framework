// The guards that `auth` binds in `HTTP_GUARDS`: `auth: 'session'` and `permission`.
import { TENANT_SCOPE, tenantScope } from '@launchwrighthq/db';
import { errorBody, type GuardResult, type HttpGuard, type Middleware, type RequestContext } from '@launchwrighthq/http';
import { type Actor, LaunchwrightError } from '@launchwrighthq/kernel';
import { requestGrants, requirePermission } from '@launchwrighthq/rbac';
import { AUTH, CONSOLE_KINDS, SESSIONS } from '../tokens.mts';
import { cookieSession } from './acting-account.mts';
import { routeAudience, unknownAudience } from './audiences.mts';
import { bearerToken, requestPlace } from './request.mts';
import type { SessionActor } from './sessions.mts';

/**
 * The routes that a user who needs the second factor (a role of `auth.totp.requiredFor`, or an
 * audience with `totpRequired`) may use before the factor is on: enroll, confirm, read the
 * session, sign out.
 */
const ENROLLMENT_ROUTES = new Set(['totp.enroll', 'totp.verify', 'session.current', 'sign-out']);

/** The tenant of the request scope, or undefined when no `TenantScope` is bound and no default applies. */
export function requestTenant(ctx: RequestContext): string | undefined {
  try {
    return ctx.get(TENANT_SCOPE).tenantId;
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'db.tenant.missing') return undefined;
    throw err;
  }
}

/** The session actor of the request, or undefined. The `auth: 'session'` guard sets it. */
export function sessionActorOf(ctx: RequestContext): SessionActor | undefined {
  const a = ctx.actor as Partial<SessionActor> | undefined;
  return a?.via === 'session' && typeof a.sessionId === 'string' ? (a as SessionActor) : undefined;
}

/**
 * Reads the session and sets `ctx.actor` when it is live. A request with `Authorization: Session
 * <token>` counts only as a `bearer` session, and a request without it only through the session
 * cookie as a `cookie` session. Only the cookie and the sessions of the audience of the route
 * count (`sessionAudience`, else `default`). A cookie request with the header of `auth.accounts.header`
 * acts as the user it names (`cookieSession`). A session of another tenant than the request scope does not
 * count. Without a bound tenant, the session's tenant is bound as `TENANT_SCOPE` in the request scope.
 * When the console kind of the audience has a principal resolver, it runs on each request: a refusal
 * makes the session not count, and a principal goes into `actor.principal`.
 */
export async function attachSession(ctx: RequestContext): Promise<SessionActor | undefined> {
  const found = sessionActorOf(ctx);
  if (found !== undefined) return found;
  const sessions = ctx.get(SESSIONS);
  const bearer = bearerToken(ctx.req);
  const place = requestPlace(ctx);
  const picked =
    bearer !== undefined
      ? await sessions.verify(bearer, { transport: 'bearer', place, audience: routeAudience(ctx.route) }).then((session) => (session === null ? null : { session, pinned: false }))
      : await cookieSession(ctx, place);
  if (picked === null) return undefined;
  const { session, pinned } = picked;
  const tenant = requestTenant(ctx);
  if (tenant !== undefined && tenant !== session.tenantId) return undefined;
  const principal = await ctx.get(CONSOLE_KINDS).principalOf(session);
  if (principal === null) return undefined;
  if (tenant === undefined) ctx.container.instance(TENANT_SCOPE, tenantScope(session.tenantId));
  const actor: SessionActor = { ...sessions.actorOf(session), ...(pinned ? { pinned } : {}), ...(principal !== undefined ? { principal } : {}) };
  ctx.actor = actor;
  return actor;
}

function guardOf(audiences?: () => readonly string[]): HttpGuard {
  return (route): GuardResult | undefined => {
    if (route.auth === undefined || !route.auth.includes('session')) return undefined;
    const audience = routeAudience(route);
    const known = audiences?.();
    if (known !== undefined && !known.includes(audience)) throw unknownAudience(audience, known);
    const only = route.auth.every((m) => m === 'session');
    const enrolling = route.id !== undefined && ENROLLMENT_ROUTES.has(route.id);
    const middleware: Middleware = async (ctx, next) => {
      const actor = await attachSession(ctx);
      if (actor === undefined && only) return errorBody(401, 'auth.unauthenticated', 'Sign in first');
      if (actor !== undefined && !enrolling && (await ctx.get(AUTH).secondFactorMissing(actor, () => requestGrants(ctx, actor).then((g) => g.roles)))) {
        return errorBody(403, 'auth.totp.required', 'This needs the second factor. Turn it on first');
      }
      return next();
    };
    return { middleware, enforces: only ? ['auth'] : [] };
  };
}

/**
 * The guard of `auth: 'session'`. For a route whose `auth` is only `session`, a request without
 * a live session of the audience of the route gets `401 { error: { code: 'auth.unauthenticated' } }`,
 * and the guard enforces `auth`. For a list with other methods (`['session', 'api-key']`), it only
 * sets the actor when a session is live, and it does not enforce `auth`: the guard of the other
 * method must run after it and refuse a request without an actor.
 */
export const sessionGuard: HttpGuard = guardOf();

/**
 * `sessionGuard` for an app with the audiences `audiences`, a list or a function that gives the list
 * when a route is built. A route whose `sessionAudience` names another audience throws
 * `auth.audience.unknown` when the routes are built. `authProvider` binds it with the audiences of
 * config and of the console kinds.
 */
export function sessionGuardFor(audiences: readonly string[] | (() => readonly string[])): HttpGuard {
  return guardOf(typeof audiences === 'function' ? audiences : () => audiences);
}

/** The guard of `permission`: `requirePermission` of `rbac` on the actor that a session guard set. */
export const permissionGuard: HttpGuard = (route): GuardResult | undefined => {
  if (route.permission === undefined) return undefined;
  const gate = requirePermission(route.permission);
  const middleware: Middleware = (ctx, next) => gate({ actor: ctx.actor as Actor | undefined, container: ctx.container, vars: ctx.vars }, next);
  return { middleware, enforces: ['permission'] };
};

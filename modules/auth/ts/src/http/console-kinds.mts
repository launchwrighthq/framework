// The routes of one console kind: enter with a console link, read the session, sign out. Each
// route reads only the cookie of the audience of the kind.
import type { HandlerArgs, RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { routeAudience } from '../services/audiences.mts';
import type { ConsoleKind } from '../services/console-kinds.mts';
import { withCookies } from '../services/cookies.mts';
import { authError } from '../services/errors.mts';
import { requestTenant } from '../services/guard.mts';
import { requestPlace } from '../services/request.mts';
import { CONSOLE_KINDS, CONSOLE_SESSIONS, SESSIONS } from '../tokens.mts';
import { actorOf } from './handlers.mts';

/** The console kind of the audience of the route. */
function kindOf(ctx: RequestContext): ConsoleKind {
  const audience = routeAudience(ctx.route);
  const kind = ctx.get(CONSOLE_KINDS).ofAudience(audience);
  if (kind === undefined) throw authError(404, 'auth.console.unknown', `No console kind has the audience "${audience}"`);
  return kind;
}

/**
 * `POST <prefix>/enter` `{ token }`: spends a console link of the kind of the route and sets the
 * session cookie of its audience. Every refusal gives 410 `auth.link.expired`.
 */
export async function enterConsole({ ctx, input }: HandlerArgs): Promise<Response> {
  const parsed = z.object({ token: z.string() }).safeParse(input);
  if (!parsed.success) throw authError(410, 'auth.link.expired', 'The link is expired', { cause: parsed.error });
  const kind = kindOf(ctx);
  const { token, session, principal } = await ctx.get(CONSOLE_SESSIONS).enter({
    consoleKind: kind.name,
    token: parsed.data.token,
    tenantId: requestTenant(ctx),
    host: ctx.url.host,
    ip: ctx.ip,
    place: requestPlace(ctx),
  });
  const body = {
    userId: session.userId,
    consoleKind: kind.name,
    principalId: session.principalId,
    loginAs: session.kind === 'login-as',
    expiresAt: session.expiresAt.toISOString(),
    ...(principal !== undefined ? { principal } : {}),
  };
  return withCookies(Response.json(body), [ctx.get(SESSIONS).cookie(token, session)]);
}

/** `GET <prefix>/session`: the console session of the request, with its principal and the operator of a `login-as` session. */
export function consoleSession({ ctx }: HandlerArgs): Record<string, unknown> {
  const actor = actorOf(ctx);
  return {
    sessionId: actor.sessionId,
    userId: actor.userId,
    consoleKind: kindOf(ctx).name,
    principalId: actor.principalId ?? null,
    principal: actor.principal ?? null,
    loginAs: actor.kind === 'login-as',
    actorId: actor.kind === 'login-as' ? (actor.impersonatorId ?? null) : null,
    banner: actor.banner,
  };
}

/** `POST <prefix>/sign-out`: ends the console session of the request and clears its cookie. */
export async function signOutConsole({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const sessions = ctx.get(SESSIONS);
  await sessions.end(actor.sessionId, 'signed-out', actor);
  return withCookies(new Response(null, { status: 204 }), [sessions.clearCookie(kindOf(ctx).audience)]);
}

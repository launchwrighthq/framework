// The acting account of one cookie request. With
// `auth.accounts.header` set, the header names a user id, and the session of that user among the
// session tokens of this browser acts. It never moves the active account of the session cookie.
import type { RequestContext } from '@launchwrighthq/http';
import type { Place } from '../schema/index.mts';
import { AUTH, SESSIONS } from '../tokens.mts';
import { audienceCookie, DEFAULT_AUDIENCE, routeAudience } from './audiences.mts';
import { readCookie } from './cookies.mts';
import type { SessionInfo } from './sessions.mts';

/**
 * The cookie of the other signed-in accounts of the audience `default`: their session tokens,
 * comma separated. Another audience keeps its own cookie, `__Host-lw_accounts_<audience>`.
 */
export const ACCOUNTS_COOKIE = '__Host-lw_accounts';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The session tokens of the accounts cookie of an audience. */
export function accountTokens(req: Request, audience: string = DEFAULT_AUDIENCE): string[] {
  return (readCookie(req, audienceCookie(ACCOUNTS_COOKIE, audience)) ?? '').split(',').filter((t) => TOKEN.test(t));
}

/**
 * The user id of the account header, or undefined: the option is off, the header is absent, or
 * the request carries `Authorization` (a bearer session or an API key). An empty header names no user.
 */
export function pinnedUser(ctx: RequestContext): string | undefined {
  const name = ctx.get(AUTH).config.accounts.header;
  if (name === undefined || ctx.req.headers.has('authorization')) return undefined;
  return ctx.req.headers.get(name)?.trim();
}

/**
 * The live cookie session of the request, in the audience of its route. With an account header,
 * only a session of the named user counts, from the session cookie or the accounts cookie, and
 * nothing falls back to another account. `pinned` is true when the session is not the one of the
 * session cookie.
 */
export async function cookieSession(ctx: RequestContext, place: Place): Promise<{ session: SessionInfo; pinned: boolean } | null> {
  const sessions = ctx.get(SESSIONS);
  const audience = routeAudience(ctx.route);
  const own = readCookie(ctx.req, sessions.cookieName(audience));
  const userId = pinnedUser(ctx);
  if (userId === undefined) {
    const session = await sessions.verify(own, { transport: 'cookie', place, audience });
    return session === null ? null : { session, pinned: false };
  }
  const [found] = await sessions.verifyMany([own, ...accountTokens(ctx.req, audience)], { transport: 'cookie', place, userId, audience });
  return found === undefined ? null : { session: found.session, pinned: found.index > 0 };
}

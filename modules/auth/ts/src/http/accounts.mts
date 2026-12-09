// Several accounts in one browser. Off by default: `auth.accounts.maxPerDevice = 1`. When it is above 1,
// the session cookie holds the acting account and `__Host-lw_accounts` the tokens of the other
// signed-in accounts of this browser. Each session audience has its own pair of cookies.
import type { HandlerArgs, RequestContext } from '@launchwrighthq/http';
import { CLOCK } from '@launchwrighthq/kernel';
import { clearCookie, readCookie, setCookie, withCookies } from '../services/cookies.mts';
import { ACCOUNTS_COOKIE, accountTokens } from '../services/acting-account.mts';
import { audienceCookie, routeAudience } from '../services/audiences.mts';
import { authError } from '../services/errors.mts';
import type { SessionInfo } from '../services/sessions.mts';
import { AUTH, SESSIONS, USERS } from '../tokens.mts';
import { actorOf } from './handlers.mts';
import { maskEmail } from './identities.mts';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function max(ctx: RequestContext): number {
  return ctx.get(AUTH).config.accounts.maxPerDevice;
}

function assertOn(ctx: RequestContext): void {
  if (max(ctx) <= 1) throw authError(404, 'auth.accounts.off', 'Several accounts per browser is off');
}

/** The live sessions of the accounts cookie, with their tokens. */
async function liveOthers(ctx: RequestContext): Promise<Array<{ token: string; session: SessionInfo }>> {
  const audience = routeAudience(ctx.route);
  return ctx.get(SESSIONS).verifyMany(accountTokens(ctx.req, audience), { audience });
}

/** The session of the session cookie of the route's audience, with its token. */
async function heldSession(ctx: RequestContext): Promise<{ token: string | undefined; session: SessionInfo | null }> {
  const sessions = ctx.get(SESSIONS);
  const audience = routeAudience(ctx.route);
  const token = readCookie(ctx.req, sessions.cookieName(audience));
  return { token, session: await sessions.verify(token, { audience }) };
}

function accountsCookie(ctx: RequestContext, tokens: string[], session: SessionInfo): string {
  const name = audienceCookie(ACCOUNTS_COOKIE, session.audience);
  if (tokens.length === 0) return clearCookie(name);
  return setCookie(name, tokens.join(','), { maxAge: (session.expiresAt.getTime() - ctx.get(CLOCK).now()) / 1000 });
}

/**
 * The cookies of a new sign-in when several accounts are on: the session of another user that
 * this browser held moves into the accounts cookie, up to `maxPerDevice - 1` accounts (the oldest
 * drops out). Without the option, or with no other session, it gives nothing.
 */
export async function keepOtherAccount(ctx: RequestContext, signedIn: SessionInfo): Promise<string[]> {
  if (max(ctx) <= 1) return [];
  const { token: current, session: held } = await heldSession(ctx);
  if (current === undefined || held === null || held.userId === signedIn.userId) return [];
  const live = await liveOthers(ctx);
  const tokens = [current, ...live.filter((o) => o.session.userId !== signedIn.userId && o.session.id !== held.id).map((o) => o.token)].slice(0, max(ctx) - 1);
  return [accountsCookie(ctx, tokens, signedIn)];
}

/**
 * `GET /auth/accounts`: the signed-in accounts of this browser, the acting one first. When the
 * account header picked the acting one, the account of the session cookie follows it.
 */
export async function listAccounts({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  assertOn(ctx);
  const actor = actorOf(ctx);
  const users = ctx.get(USERS);
  const held = actor.pinned === true ? (await heldSession(ctx)).session : null;
  const rest = [...(held === null ? [] : [held]), ...(await liveOthers(ctx)).map((o) => o.session)].filter((s) => s.id !== actor.sessionId);
  const rows = [{ userId: actor.userId, current: true }, ...rest.map((s) => ({ userId: s.userId, current: false }))];
  const accounts = [];
  for (const row of rows) {
    const user = await users.find(actor.tenantId, row.userId);
    if (user !== undefined) accounts.push({ userId: user.id, displayName: user.displayName, email: maskEmail(user.email), current: row.current });
  }
  return { accounts, max: max(ctx) };
}

/** `POST /auth/accounts/:userId/use`: makes another signed-in account the acting one. */
export async function useAccount({ ctx }: HandlerArgs): Promise<Response> {
  assertOn(ctx);
  actorOf(ctx);
  const sessions = ctx.get(SESSIONS);
  const live = await liveOthers(ctx);
  const target = live.find((o) => o.session.userId === ctx.params.userId);
  if (target === undefined) throw authError(404, 'auth.account.unknown', 'This browser has no session of that account');
  const current = readCookie(ctx.req, sessions.cookieName(routeAudience(ctx.route))) ?? '';
  const rest = [current, ...live.filter((o) => o !== target).map((o) => o.token)].filter((t) => TOKEN.test(t));
  return withCookies(Response.json({ userId: target.session.userId }), [sessions.cookie(target.token, target.session), accountsCookie(ctx, rest, target.session)]);
}

/** `POST /auth/accounts/:userId/sign-out`: ends the session of another signed-in account of this browser. */
export async function signOutAccount({ ctx }: HandlerArgs): Promise<Response> {
  assertOn(ctx);
  const actor = actorOf(ctx);
  const live = await liveOthers(ctx);
  const target = live.find((o) => o.session.userId === ctx.params.userId);
  if (target === undefined) throw authError(404, 'auth.account.unknown', 'This browser has no session of that account');
  const sessions = ctx.get(SESSIONS);
  await sessions.end(target.session.id, 'signed-out', sessions.actorOf(target.session));
  const current = await sessions.get(actor.sessionId);
  const rest = live.filter((o) => o !== target).map((o) => o.token);
  return withCookies(new Response(null, { status: 204 }), current === null ? [] : [accountsCookie(ctx, rest, current)]);
}

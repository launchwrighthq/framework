// The handoff between devices and surfaces, and the visitor routes:
// web login, the PWA claim, the visitor poll and the visitor claim of a PWA manifest.
import { TENANT_SCOPE } from '@launchwrighthq/db';
import type { HandlerArgs, HttpError, RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { FirstTouch } from '../schema/index.mts';
import { DEFAULT_AUDIENCE, routeAudience } from '../services/audiences.mts';
import { withCookies } from '../services/cookies.mts';
import { authError, parseInput } from '../services/errors.mts';
import { attachSession } from '../services/guard.mts';
import type { LinkTokenKind } from '../services/link-tokens.mts';
import { AUTH, LINK_TOKENS, SESSIONS, USERS, VISITORS } from '../tokens.mts';
import { sessionBody, signInRequest } from './handlers.mts';

const targetInput = z.object({ target: z.enum(['web', 'telegram', 'pwa', 'app']) });

/** The URL of a handoff target with the token, from `auth.handoff.<target>` or the default of the origin. */
function handoffUrl(ctx: RequestContext, target: 'web' | 'telegram' | 'pwa' | 'app', token: string): string {
  const req = signInRequest(ctx);
  const cfg = ctx.get(AUTH).config.handoff;
  const defaults = { web: `${req.origin}/?lw_login={token}`, pwa: `${req.origin}/?lw_claim={token}`, telegram: undefined, app: undefined };
  const template = cfg[target] ?? defaults[target];
  if (template === undefined) throw authError(400, 'auth.handoff.target', `Config auth.handoff.${target} is not set`);
  return template.replace('{token}', encodeURIComponent(token));
}

/**
 * `POST /auth/handoff` `{ target }`: a URL that carries this account to another surface.
 * - `web`: a `web-login` token (10 minutes) that `handoff.claim` spends in a browser.
 * - `pwa`: a `pwa-claim` token (7 days) for the manifest `start_url`. A visitor gets a visitor claim.
 * - `telegram`: a `connect` token for the Mini App to confirm. A visitor gets a `visitor-sign-in`
 *   token, and the browser then polls `handoff.wait`.
 * - `app`: an `app-link` token for the native app.
 */
export async function startHandoff({ ctx, input }: HandlerArgs): Promise<Response> {
  const { target } = parseInput(targetInput, input);
  const actor = await attachSession(ctx);
  const tokens = ctx.get(LINK_TOKENS);
  const tenantId = ctx.get(TENANT_SCOPE).tenantId;
  if (actor !== undefined) {
    const kinds: Record<typeof target, LinkTokenKind> = { web: 'web-login', pwa: 'pwa-claim', telegram: 'connect', app: 'app-link' };
    const intent = target === 'web' || target === 'pwa' ? 'sign-in' : 'link';
    const { token, row } = await tokens.mint({ tenantId, kind: kinds[target], userId: actor.userId, audience: actor.audience ?? DEFAULT_AUDIENCE, intent });
    return Response.json({ url: handoffUrl(ctx, target, token), expiresAt: row.expiresAt.toISOString() });
  }
  if (target !== 'telegram' && target !== 'pwa') throw authError(401, 'auth.unauthenticated', 'Sign in first');
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(tenantId, cookie.value);
  const cookies = cookie.setCookie === undefined ? [] : [cookie.setCookie];
  if (target === 'pwa') {
    const origin = signInRequest(ctx).origin;
    return withCookies(Response.json({ url: `${origin}/?lw_visitor=${encodeURIComponent(visitors.claimFor(visitor.id))}` }), cookies);
  }
  const { token, row } = await tokens.mint({ tenantId, kind: 'visitor-sign-in', visitorId: visitor.id, intent: 'sign-in' });
  return withCookies(Response.json({ url: handoffUrl(ctx, 'telegram', token), expiresAt: row.expiresAt.toISOString() }), cookies);
}

/** Opens a session of `userId` on this request, with the cookie or the bearer token of the request facts. */
async function openFor(ctx: RequestContext, userId: string, method: string): Promise<Response> {
  const req = signInRequest(ctx);
  const user = await ctx.get(USERS).canonical(req.tenantId, userId);
  if (user === undefined || user.status !== 'active') throw authError(403, 'auth.user.blocked', 'This account is blocked');
  const { token, session } = await ctx.get(AUTH).openSession(user, method, req);
  const body = { claimed: true, ...sessionBody(session), ...(session.transport === 'bearer' ? { sessionToken: token } : {}) };
  return withCookies(Response.json(body), session.transport === 'bearer' ? [] : [ctx.get(SESSIONS).cookie(token, session)]);
}

/**
 * `POST /auth/handoff/claim` `{ token }`: spends a `web-login` or `pwa-claim` token and opens a
 * session of its user here. It serves `claimSession` of `client`. A spent, expired or unknown
 * token, and a token minted in another session audience than the route's, give 410
 * `auth.handoff.invalid`. A token of another audience stays unspent.
 */
export async function claimHandoff({ ctx, input }: HandlerArgs): Promise<Response> {
  const { token } = parseInput(z.object({ token: z.string().min(1) }), input);
  const tokens = ctx.get(LINK_TOKENS);
  const tenantId = ctx.get(TENANT_SCOPE).tenantId;
  const kinds = ['web-login', 'pwa-claim'] as const;
  const live = await tokens.peek(tenantId, token, kinds);
  if (live === null || (live.audience ?? DEFAULT_AUDIENCE) !== routeAudience(ctx.route)) throw invalidHandoff();
  const row = await tokens.spend(tenantId, token, kinds);
  if (row?.userId == null) throw invalidHandoff();
  return openFor(ctx, row.userId, 'handoff');
}

function invalidHandoff(): HttpError {
  return authError(410, 'auth.handoff.invalid', 'The link is not valid. Start again');
}

/**
 * `GET /auth/handoff/wait`: the poll of a visitor browser after a Telegram confirm. The first poll
 * after the confirm takes the pending user in one locked update and gets the session; every other
 * poll gets `{ waiting: true }`. Only a poll in the session audience of the confirm takes the user.
 */
export async function waitHandoff({ ctx }: HandlerArgs): Promise<Response> {
  const visitors = ctx.get(VISITORS);
  const tenantId = ctx.get(TENANT_SCOPE).tenantId;
  const value = visitors.cookieOf(ctx.req);
  const visitor = value === undefined ? undefined : await visitors.find(tenantId, value);
  if (visitor === undefined) return Response.json({ waiting: true });
  const userId = await visitors.takePending(tenantId, visitor.id, { audience: routeAudience(ctx.route) });
  if (userId === null) return Response.json({ waiting: true });
  return openFor(ctx, userId, 'handoff');
}

const touchInput = z
  .object({
    surface: z.string().max(20).optional(),
    channel: z.string().max(60).optional(),
    utm: z.record(z.string().max(40), z.string().max(200)).optional(),
    referrer: z.string().max(500).optional(),
    clickId: z.string().max(200).optional(),
  })
  .strict();

/**
 * `POST /auth/visitor` `{ surface?, channel?, utm?, referrer?, clickId? }`: reads or mints the
 * visitor cookie and writes the visitor row. The first touch counts once. Gives `{ visitorId }`.
 */
export async function touchVisitor({ ctx, input }: HandlerArgs): Promise<Response> {
  const touch = parseInput(touchInput, input ?? {}) as FirstTouch;
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(ctx.get(TENANT_SCOPE).tenantId, cookie.value, touch);
  return withCookies(Response.json({ visitorId: visitor.id, attached: visitor.userId !== null }), cookie.setCookie === undefined ? [] : [cookie.setCookie]);
}

/**
 * `POST /auth/visitor/claim` `{ claim }`: in an installed PWA, sets the visitor cookie of the
 * browser that made the claim (signed, 7 days, many reads). A bad or expired claim gives 410
 * `auth.visitor.claim`.
 */
export async function claimVisitor({ ctx, input }: HandlerArgs): Promise<Response> {
  const { claim } = parseInput(z.object({ claim: z.string().min(1).max(200) }), input);
  const cookie = await ctx.get(VISITORS).redeemClaim(ctx.get(TENANT_SCOPE).tenantId, claim);
  if (cookie === null) throw authError(410, 'auth.visitor.claim', 'The claim is not valid');
  return withCookies(Response.json({ claimed: true }), [cookie]);
}

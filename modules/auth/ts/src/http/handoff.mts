// The handoff between devices and surfaces, and the visitor routes:
// web login, the PWA claim, the visitor poll and the visitor claim of a PWA manifest.
import { TENANT_SCOPE } from '@launchwrighthq/db';
import type { HandlerArgs, HttpError, RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { initDataBotId, TelegramInitDataMethod } from '../drivers/method/telegram-initdata.mts';
import type { FirstTouch } from '../schema/index.mts';
import { DEFAULT_AUDIENCE, routeAudience } from '../services/audiences.mts';
import { type Continuation, continuationBody, continuationInput } from '../services/continuation.mts';
import { withCookies } from '../services/cookies.mts';
import { authError, parseInput } from '../services/errors.mts';
import { attachSession } from '../services/guard.mts';
import type { LinkTokenKind } from '../services/link-tokens.mts';
import { AUTH, AUTH_METHODS, LINK_TOKENS, SESSIONS, USERS, VISITORS } from '../tokens.mts';
import { sessionBody, signInRequest } from './handlers.mts';
import { handoffUrl } from './handoff-url.mts';

const targetInput = z.object({ target: z.enum(['web', 'telegram', 'pwa', 'app']), continuation: continuationInput.optional() });

/**
 * `POST /auth/handoff` `{ target, continuation? }`: a URL that carries this account to another surface.
 * - `web`: a `web-login` token (10 minutes) that `handoff.claim` spends in a browser.
 * - `pwa`: a `pwa-claim` token (7 days) for the manifest `start_url`. A visitor gets a visitor claim.
 * - `telegram`: a `connect` token for the Mini App to confirm. A visitor gets a `visitor-sign-in`
 *   token, and the browser then polls `handoff.wait`.
 * - `app`: an `app-link` token for the native app.
 * The claim, the confirm and the poll answer the `continuation`. A visitor claim has no token row, so
 * `pwa` of a visitor refuses one.
 */
export async function startHandoff({ ctx, input }: HandlerArgs): Promise<Response> {
  const { target, continuation } = parseInput(targetInput, input);
  const carried = continuationBody(continuation);
  const actor = await attachSession(ctx);
  const tokens = ctx.get(LINK_TOKENS);
  const tenantId = ctx.get(TENANT_SCOPE).tenantId;
  if (actor !== undefined) {
    const kinds: Record<typeof target, LinkTokenKind> = { web: 'web-login', pwa: 'pwa-claim', telegram: 'connect', app: 'app-link' };
    const intent = target === 'web' || target === 'pwa' ? 'sign-in' : 'link';
    const urlOf = await handoffUrl(ctx, target);
    const { token, row } = await tokens.mint({ tenantId, kind: kinds[target], userId: actor.userId, audience: actor.audience ?? DEFAULT_AUDIENCE, intent, ...carried });
    return Response.json({ url: urlOf(token), expiresAt: row.expiresAt.toISOString() });
  }
  if (target !== 'telegram' && target !== 'pwa') throw authError(401, 'auth.unauthenticated', 'Sign in first');
  if (target === 'pwa' && continuation !== undefined) throw authError(400, 'auth.input.invalid', 'Field "continuation" needs a signed-in user for the target "pwa"');
  const urlOf = await handoffUrl(ctx, target);
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(tenantId, cookie.value);
  const cookies = cookie.setCookie === undefined ? [] : [cookie.setCookie];
  if (target === 'pwa') {
    const origin = signInRequest(ctx).origin;
    return withCookies(Response.json({ url: `${origin}/?lw_visitor=${encodeURIComponent(visitors.claimFor(visitor.id))}` }), cookies);
  }
  const { token, row } = await tokens.mint({ tenantId, kind: 'visitor-sign-in', visitorId: visitor.id, intent: 'sign-in', ...carried });
  return withCookies(Response.json({ url: urlOf(token), expiresAt: row.expiresAt.toISOString() }), cookies);
}

/** Opens a session of `userId` on this request, with the cookie or the bearer token of the request facts. */
async function openFor(ctx: RequestContext, userId: string, method: string, continuation: Continuation | null): Promise<Response> {
  const req = signInRequest(ctx);
  const user = await ctx.get(USERS).canonical(req.tenantId, userId);
  if (user === undefined || user.status !== 'active') throw authError(403, 'auth.user.blocked', 'This account is blocked');
  const { token, session } = await ctx.get(AUTH).openSession(user, method, req);
  const body = { claimed: true, ...sessionBody(session), ...continuationBody(continuation), ...(session.transport === 'bearer' ? { sessionToken: token } : {}) };
  return withCookies(Response.json(body), session.transport === 'bearer' ? [] : [ctx.get(SESSIONS).cookie(token, session)]);
}

/**
 * `POST /auth/handoff/claim` `{ token }`: spends a `web-login` or `pwa-claim` token and opens a
 * session of its user here. It serves `claimSession` of `client`. A spent, expired or unknown
 * token, and a token minted in another session audience than the route's, give 410
 * `auth.handoff.invalid`. A token of another audience stays unspent. The answer holds the
 * `continuation` of the start.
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
  return openFor(ctx, row.userId, 'handoff', row.continuation);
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
  const join = await visitors.takeJoin(tenantId, visitor.id, { audience: routeAudience(ctx.route) });
  if (join === null) return Response.json({ waiting: true });
  return openFor(ctx, join.userId, 'handoff', join.continuation);
}

const touchInput = z
  .object({
    surface: z.string().max(20).optional(),
    channel: z.string().max(60).optional(),
    utm: z.record(z.string().max(40), z.string().max(200)).optional(),
    referrer: z.string().max(500).optional(),
    clickId: z.string().max(200).optional(),
    landing: z.string().max(500).optional(),
    initData: z.string().min(1).max(8192).optional(),
    bot: initDataBotId.optional(),
  })
  .strict();

const MAX_LANDING = 300;
const MAX_USER_AGENT = 400;

/** The path of a URL under `origin`, or undefined. The query stays out: it can hold a sign-in token. */
function pathUnder(value: string | null | undefined, origin: string): string | undefined {
  if (value == null || value === '') return undefined;
  try {
    const url = new URL(value, origin);
    return url.origin === origin ? url.pathname.slice(0, MAX_LANDING) : undefined;
  } catch (cause) {
    if (cause instanceof TypeError) return undefined;
    throw cause;
  }
}

/**
 * The first touch of a touch request. The server takes `userAgent` from the request header, and
 * `landing` from a same-origin `Referer` (else the `landing` path of the body). `startParam` comes
 * only from a Mini App `initData` that the `telegram-initdata` method checks, for the bot `bot`.
 */
async function firstTouchOf(ctx: RequestContext, tenantId: string, body: z.infer<typeof touchInput>): Promise<FirstTouch> {
  const { landing, initData, bot, ...touch } = body;
  const origin = ctx.get(AUTH).config.baseUrl?.replace(/\/+$/, '') ?? ctx.url.origin;
  const path = pathUnder(ctx.req.headers.get('referer'), origin) ?? pathUnder(landing, origin);
  const userAgent = ctx.req.headers.get('user-agent')?.trim().slice(0, MAX_USER_AGENT);
  const startParam = initData === undefined ? '' : (await initDataMethod(ctx).check(initData, { tenantId, bot, now: ctx.get(CLOCK).date() })).startParam;
  const fields: FirstTouch = touch as FirstTouch;
  return {
    ...fields,
    ...(path !== undefined ? { landing: path } : {}),
    ...(userAgent !== undefined && userAgent !== '' ? { userAgent } : {}),
    ...(startParam !== '' ? { startParam } : {}),
  };
}

/** The `telegram-initdata` method. 404 `auth.method.off` when the project did not turn it on. */
function initDataMethod(ctx: RequestContext): TelegramInitDataMethod {
  const method = ctx.get(AUTH_METHODS).method('telegram-initdata');
  if (!(method instanceof TelegramInitDataMethod)) throw authError(400, 'auth.method.unsupported', 'The telegram-initdata method cannot read initData');
  return method;
}

/**
 * `POST /auth/visitor` `{ surface?, channel?, utm?, referrer?, clickId?, landing?, initData?, bot? }`:
 * reads or mints the visitor cookie and writes the visitor row. The first touch counts once, with
 * the user agent and landing path of the request and the start parameter of a Mini App `initData`.
 * Gives `{ visitorId }`.
 */
export async function touchVisitor({ ctx, input }: HandlerArgs): Promise<Response> {
  const tenantId = ctx.get(TENANT_SCOPE).tenantId;
  const touch = await firstTouchOf(ctx, tenantId, parseInput(touchInput, input ?? {}));
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(tenantId, cookie.value, touch);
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

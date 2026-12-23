// The route handlers of `auth`. Each one is small: it builds the sign-in request
// from the context, calls the auth service and sets or clears cookies.
import { TENANT_SCOPE } from '@launchwrighthq/db';
import type { HandlerArgs, RequestContext } from '@launchwrighthq/http';
import { CLOCK, safeEqual, z } from '@launchwrighthq/kernel';
import type { StartResult } from '../drivers/method/contract.mts';
import { PasswordMethod } from '../drivers/method/password.mts';
import { audienceCookie, DEFAULT_AUDIENCE, routeAudience } from '../services/audiences.mts';
import type { SignedIn, SignInOutcome, SignInRequest } from '../services/auth.mts';
import { clearCookie, readCookie, setCookie, withCookies } from '../services/cookies.mts';
import { randomToken, signValue, verifySigned } from '../services/crypto.mts';
import { authError, parseInput } from '../services/errors.mts';
import { factsOfSession, signFacts } from '../services/facts.mts';
import { attachSession, sessionActorOf } from '../services/guard.mts';
import { clientFacts, requestPlace } from '../services/request.mts';
import type { SessionActor, SessionInfo } from '../services/sessions.mts';
import { AUTH, LINK_TOKENS, SESSIONS, VISITORS } from '../tokens.mts';
import { keepOtherAccount } from './accounts.mts';
import { linkWithMethod } from './identities.mts';
import { linkConfirmPage } from './link-page.mts';

/** The cookie of an open second-factor step. */
export const SECOND_FACTOR_COOKIE = '__Host-lw_2fa';
/** The signed cookie of a trusted browser. */
export const TRUSTED_COOKIE = '__Host-lw_trusted';
/** The signed cookie that keeps the OIDC state, nonce and PKCE verifier between start and callback. */
export const OIDC_COOKIE = '__Host-lw_oidc';
/**
 * During an impersonation in the audience `default`: the session token of the real user, to
 * restore it on stop. Another audience keeps its own cookie, `__Host-lw_origin_<audience>`.
 */
export const ORIGIN_COOKIE = '__Host-lw_origin';

/**
 * The signed facts of a sign-in that ended with a redirect. `GET /auth/session` answers them for the
 * session that they came with.
 */
export const FACTS_COOKIE = '__Host-lw_facts';
const FACTS_SECONDS = 300;

/** The CSRF value of the magic-link confirm form. `HttpOnly`, `SameSite=Strict`. */
export const LINK_CSRF_COOKIE = '__Host-lw_link';

const CSRF_FORMAT = /^[A-Za-z0-9_-]{43}$/;

function service(ctx: RequestContext) {
  return ctx.get(AUTH);
}

/** The sign-in request of a route context. The session that it opens belongs to the audience of the route. */
export function signInRequest(ctx: RequestContext, method?: string): SignInRequest {
  const { config } = service(ctx);
  const origin = config.baseUrl?.replace(/\/+$/, '') ?? ctx.url.origin;
  const base = ctx.route?.basePrefix ?? '/auth';
  const trusted = readCookie(ctx.req, TRUSTED_COOKIE);
  const { telegram } = config.handoff;
  return {
    tenantId: ctx.get(TENANT_SCOPE).tenantId,
    ...(ctx.ip !== undefined ? { ip: ctx.ip } : {}),
    locale: ctx.locale,
    origin,
    linkUrl: `${origin}${base}/magic-link/{token}`,
    callbackUrl: `${origin}${base}/oidc/${method ?? 'unknown'}/callback`,
    place: requestPlace(ctx),
    audience: routeAudience(ctx.route),
    ...(trusted !== undefined ? { trustedCookie: trusted } : {}),
    ...(typeof telegram === 'function' ? { telegramHandoff: async () => telegram(ctx, 'telegram') } : {}),
    ...clientFacts(ctx.req),
    ...visitorOf(ctx),
  };
}

/** The visitor cookie of the request, as a field of `SignInRequest`. */
function visitorOf(ctx: RequestContext): { visitorCookie?: string } {
  const value = ctx.get(VISITORS).cookieOf(ctx.req);
  return value === undefined ? {} : { visitorCookie: value };
}

/** The JSON form of a session for its own user. */
export function sessionBody(session: SessionInfo): Record<string, unknown> {
  return {
    sessionId: session.id,
    userId: session.userId,
    kind: session.kind,
    banner: session.banner,
    impersonatorId: session.impersonatorId,
    deviceId: session.deviceId,
    transport: session.transport,
    expiresAt: session.expiresAt.toISOString(),
  };
}

/**
 * The cookies of a sign-in outcome. A `bearer` session sets no session cookie: its token is in the
 * answer body.
 */
async function outcomeCookies(ctx: RequestContext, outcome: SignInOutcome): Promise<string[]> {
  const sessions = ctx.get(SESSIONS);
  if (outcome.kind === 'session') {
    if (outcome.session.transport === 'bearer') return [clearCookie(SECOND_FACTOR_COOKIE)];
    return [...(await keepOtherAccount(ctx, outcome.session)), sessions.cookie(outcome.token, outcome.session), clearCookie(SECOND_FACTOR_COOKIE)];
  }
  const seconds = service(ctx).config.totp.challengeMs / 1000;
  return [setCookie(SECOND_FACTOR_COOKIE, outcome.challenge, { maxAge: seconds })];
}

/** The body of a session outcome: the session, and the token of a `bearer` session. */
function sessionOutcomeBody(outcome: SignedIn): Record<string, unknown> {
  return { ...sessionBody(outcome.session), created: outcome.how === 'created', ...factsBody(outcome), ...tokenBody(outcome) };
}

/** The token of a `bearer` session. Another session has its token in the cookie only. */
function tokenBody(outcome: SignedIn): Record<string, unknown> {
  return outcome.session.transport === 'bearer' ? { sessionToken: outcome.token } : {};
}

function factsBody(outcome: SignedIn): Record<string, unknown> {
  return outcome.facts === undefined ? {} : { facts: outcome.facts };
}

/** A JSON answer: `{ sessionId, userId, ... }`, or `{ secondFactor: 'totp' }` with the challenge cookie. */
async function jsonOutcome(ctx: RequestContext, outcome: SignInOutcome): Promise<Response> {
  const body = outcome.kind === 'session' ? sessionOutcomeBody(outcome) : { secondFactor: 'totp' };
  return withCookies(Response.json(body), await outcomeCookies(ctx, outcome));
}

/** A 303 to `auth.redirects.afterSignIn`, or to `secondFactor` when the user has TOTP on. */
async function redirectOutcome(ctx: RequestContext, outcome: SignInOutcome, extra: string[] = []): Promise<Response> {
  const { redirects, secret } = service(ctx).config;
  const location = outcome.kind === 'session' ? redirects.afterSignIn : redirects.secondFactor;
  const facts = outcome.kind === 'session' && outcome.facts !== undefined ? [setCookie(FACTS_COOKIE, signFacts(secret, outcome.session.id, outcome.facts), { maxAge: FACTS_SECONDS })] : [];
  return withCookies(new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } }), [...(await outcomeCookies(ctx, outcome)), ...facts, ...extra]);
}

function started(result: StartResult): Response {
  return Response.json({ sent: result.sent === true }, { status: 202 });
}

/** The session actor of a route with `auth: 'session'`. */
export function actorOf(ctx: RequestContext): SessionActor {
  const actor = sessionActorOf(ctx);
  if (actor === undefined) throw authError(401, 'auth.unauthenticated', 'Sign in first');
  return actor;
}

/**
 * The `Set-Cookie` values that remove the session cookie of the actor's audience after the
 * actor's session ended. None when `auth.accounts.header` picked the actor: the session cookie
 * holds another account.
 */
export function endedSessionCookies(ctx: RequestContext, actor: SessionActor): string[] {
  const cookie = actor.pinned === true ? undefined : ctx.get(SESSIONS).clearCookie(actor.audience);
  return cookie === undefined ? [] : [cookie];
}

/** An impersonation swaps the session cookie, so an actor that the account header picked gets 409 `auth.account.pinned`. */
export function assertCookieActor(actor: SessionActor): void {
  if (actor.pinned === true) throw authError(409, 'auth.account.pinned', 'Start this from the active account of the browser');
}

/** `POST /auth/magic-link` `{ email }`: sends a link. Always 202, so the answer does not tell whether the account exists. */
export async function requestMagicLink({ ctx, input }: HandlerArgs): Promise<Response> {
  return started(await service(ctx).start('magic-link', input, signInRequest(ctx)));
}

/**
 * `GET /auth/magic-link/:token`: the confirm page. It never reads or spends the link, so the page
 * is the same for a valid and an invalid token. It keeps the CSRF value of the form in an
 * `HttpOnly` cookie, and reuses a live one so two open links both work.
 */
export async function consumeMagicLink({ ctx }: HandlerArgs): Promise<Response> {
  const csrf = linkCsrf(ctx);
  const { redirects } = service(ctx).config;
  const page = linkConfirmPage(ctx.params.token ?? '', csrf, [redirects.afterSignIn, redirects.secondFactor]);
  return withCookies(page, [linkCsrfCookie(ctx, csrf)]);
}

/** The CSRF value of the link cookie: the live one of the request, else a new one. */
function linkCsrf(ctx: RequestContext): string {
  const current = readCookie(ctx.req, LINK_CSRF_COOKIE);
  return current !== undefined && CSRF_FORMAT.test(current) ? current : randomToken();
}

function linkCsrfCookie(ctx: RequestContext, csrf: string): string {
  return setCookie(LINK_CSRF_COOKIE, csrf, { maxAge: service(ctx).config.linkCsrfSeconds, sameSite: 'Strict' });
}

/** True when the caller asks for JSON, as the sign-in screens of `@launchwrighthq/auth/ui/*` do. */
function wantsJson(ctx: RequestContext): boolean {
  return (ctx.req.headers.get('accept') ?? '').includes('application/json');
}

/**
 * `GET /auth/link-csrf`: the CSRF value of the magic-link confirm screen, for a client page that
 * replaces the confirm page of `magic-link.consume`. It sets the same cookie as that page.
 */
export async function magicLinkCsrf({ ctx }: HandlerArgs): Promise<Response> {
  const csrf = linkCsrf(ctx);
  return withCookies(Response.json({ csrf }, { headers: { 'cache-control': 'no-store' } }), [linkCsrfCookie(ctx, csrf)]);
}

const confirmInput = z.object({ token: z.string().min(1), csrf: z.string().min(1) });

/**
 * `POST /auth/magic-link/:token` `token, csrf` (form or JSON): checks the CSRF value against the
 * cookie of the confirm page, uses the link once and sets the session cookie. A second use gives 410.
 * The answer is a 303, or with `Accept: application/json` the JSON outcome with `next`, the target
 * of the 303.
 */
export async function confirmMagicLink({ ctx, input }: HandlerArgs): Promise<Response> {
  const { token, csrf } = parseInput(confirmInput, input);
  const cookie = readCookie(ctx.req, LINK_CSRF_COOKIE);
  if (cookie === undefined || !safeEqual(cookie, csrf)) throw authError(403, 'auth.csrf.invalid', 'Open the sign-in link again');
  const outcome = await service(ctx).signIn(service(ctx).methods.linkMethod(), { token }, signInRequest(ctx));
  if (!wantsJson(ctx)) return redirectOutcome(ctx, outcome, [clearCookie(LINK_CSRF_COOKIE)]);
  const { redirects } = service(ctx).config;
  const body =
    outcome.kind === 'session'
      ? { ...sessionBody(outcome.session), created: outcome.how === 'created', ...factsBody(outcome), next: redirects.afterSignIn }
      : { secondFactor: 'totp', next: redirects.secondFactor };
  return withCookies(Response.json(body), [...(await outcomeCookies(ctx, outcome)), clearCookie(LINK_CSRF_COOKIE)]);
}

/**
 * `GET /auth/options`: the sign-in methods that are on and the redirect targets, for the sign-in
 * screens. `password: { names: true }` says that the password method takes a user name.
 * `idTokenOnly` lists the methods that take a posted ID token and have no redirect to start.
 */
export async function signInOptions({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const auth = service(ctx);
  const { methods, redirects } = auth.config;
  const password = auth.methods.enabled('password') ? auth.methods.method('password') : undefined;
  const names = password instanceof PasswordMethod && password.config.nameDomain !== undefined;
  const on = [...new Set([methods.default, ...Object.keys(methods.drivers)])];
  const idTokenOnly = on.filter((name) => auth.methods.method(name).supports('id-token') && !auth.methods.method(name).supports('redirect'));
  return { default: methods.default, methods: on, redirects, ...(names ? { password: { names: true } } : {}), ...(idTokenOnly.length > 0 ? { idTokenOnly } : {}) };
}

/** `POST /auth/otp` `{ email }`: sends a 6-digit code. */
export async function requestOtp({ ctx, input }: HandlerArgs): Promise<Response> {
  return started(await service(ctx).start('email-otp', input, signInRequest(ctx)));
}

/** `POST /auth/otp/verify` `{ email, code }`. */
export async function verifyOtp({ ctx, input }: HandlerArgs): Promise<Response> {
  return jsonOutcome(ctx, await service(ctx).signIn('email-otp', input, signInRequest(ctx)));
}

/** `POST /auth/password` `{ email, password }`. */
export async function passwordSignIn({ ctx, input }: HandlerArgs): Promise<Response> {
  return jsonOutcome(ctx, await service(ctx).signIn('password', input, signInRequest(ctx)));
}

/** `POST /auth/telegram/initdata` `{ initData }`: the Mini App sign-in. */
export async function telegramInitData({ ctx, input }: HandlerArgs): Promise<Response> {
  return jsonOutcome(ctx, await service(ctx).signIn('telegram-initdata', input, signInRequest(ctx)));
}

/** `POST /auth/device` `{ secret }`: the guest account of a native install. */
export async function deviceSignIn({ ctx, input }: HandlerArgs): Promise<Response> {
  return jsonOutcome(ctx, await service(ctx).signIn('device', input, signInRequest(ctx)));
}

/** `GET /auth/oidc/:method/start`: 302 to the provider, with the state in a signed cookie. */
export async function oidcStart({ ctx }: HandlerArgs): Promise<Response> {
  const method = ctx.params.method ?? '';
  const result = await service(ctx).start(method, {}, signInRequest(ctx, method));
  if (result.redirect === undefined || result.carry === undefined) throw authError(400, 'auth.method.unsupported', `Sign-in method "${method}" has no redirect step`);
  const { secret } = service(ctx).config;
  // `?link=1` with a session: the callback links the identity to this user instead of a sign-in.
  const link = ctx.query.link === '1' && (await attachSession(ctx)) !== undefined ? { link: '1' } : {};
  const carry = signValue(secret, Buffer.from(JSON.stringify({ method, ...link, ...result.carry })).toString('base64url'));
  return withCookies(new Response(null, { status: 302, headers: { location: result.redirect, 'cache-control': 'no-store' } }), [
    setCookie(OIDC_COOKIE, carry, { maxAge: service(ctx).config.oidcCookieSeconds }),
  ]);
}

const callbackQuery = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() });

/** `GET /auth/oidc/:method/callback?code&state`: the end of the code flow. */
export async function oidcCallback({ ctx }: HandlerArgs): Promise<Response> {
  const method = ctx.params.method ?? '';
  const q = parseInput(callbackQuery, ctx.query);
  if (q.error !== undefined) throw authError(401, 'auth.oidc.denied', 'The provider did not sign you in');
  const raw = readCookie(ctx.req, OIDC_COOKIE);
  const value = raw === undefined ? null : verifySigned(service(ctx).config.secret, raw);
  if (value === null) throw authError(401, 'auth.oidc.state', 'The sign-in has expired. Start again');
  const { method: started, link, ...carry } = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, string>;
  if (started !== method) throw authError(401, 'auth.oidc.state', 'The sign-in has expired. Start again');
  const actor = link === '1' ? await attachSession(ctx) : undefined;
  if (actor !== undefined) {
    const done = await linkWithMethod(ctx, actor, method, { code: q.code, state: q.state, carry });
    const target = `${service(ctx).config.redirects.afterSignIn}${service(ctx).config.redirects.afterSignIn.includes('?') ? '&' : '?'}linked=${done.action}`;
    return withCookies(new Response(null, { status: 303, headers: { location: target, 'cache-control': 'no-store' } }), [clearCookie(OIDC_COOKIE)]);
  }
  const outcome = await service(ctx).signIn(method, { code: q.code, state: q.state, carry }, signInRequest(ctx, method));
  return redirectOutcome(ctx, outcome, [clearCookie(OIDC_COOKIE)]);
}

/** `POST /auth/oidc/:method/id-token` `{ idToken, nonce? }`: a token of a popup or of a native app. A `nonce` must match the one of the token. */
export async function oidcIdToken({ ctx, input }: HandlerArgs): Promise<Response> {
  const method = ctx.params.method ?? '';
  const posted = parseInput(z.object({ idToken: z.string(), nonce: z.string().optional() }), input);
  return jsonOutcome(ctx, await service(ctx).signIn(method, posted, signInRequest(ctx, method)));
}

/** `GET /auth/session`: the current session, with the banner flag of an impersonation, and for 5 minutes the facts of a redirect sign-in. */
export async function currentSession({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const s = await ctx.get(SESSIONS).get(actor.sessionId);
  if (s === null) throw authError(401, 'auth.unauthenticated', 'Sign in first');
  const facts = factsOfSession(service(ctx).config.secret, readCookie(ctx.req, FACTS_COOKIE), s.id);
  return { ...sessionBody(s), tenantId: s.tenantId, ...(facts !== undefined ? { facts } : {}) };
}

/** `POST /auth/sessions/:id/revoke`. The user's own session, or any with `auth.revoke`. */
export async function revokeSession({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const s = await ctx.get(SESSIONS).revoke(ctx.params.id ?? '', actor);
  const res = new Response(null, { status: 204 });
  return s.id === actor.sessionId ? withCookies(res, endedSessionCookies(ctx, actor)) : res;
}

/** `POST /auth/sessions/revoke-others`: revokes every live session of the user but this one. Gives `{ revoked }`. */
export async function revokeOtherSessions({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  return { revoked: await ctx.get(SESSIONS).revokeAll(actor.tenantId, actor.userId, actor, actor.sessionId) };
}

/** `POST /auth/totp/recovery-codes` `{ code }`: 10 new recovery codes after a good TOTP code. The old ones stop working. */
export async function regenerateRecoveryCodes({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const { code } = parseInput(z.object({ code: z.string().trim().min(1) }), input);
  return { recoveryCodes: await service(ctx).regenerateRecoveryCodes(actor, code) };
}

/**
 * `POST /auth/sign-out`: ends this session as `signed-out`, spends the user's pending PWA claims
 * (a claim must not outlive the sign-out), and ends the real user's session during an
 * impersonation. A session that the account header picked ends alone, and the cookies stay. The
 * sessions and the cookies of the other audiences stay too.
 */
export async function signOut({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const sessions = ctx.get(SESSIONS);
  await sessions.end(actor.sessionId, 'signed-out', actor);
  if (actor.kind === 'user') await ctx.get(LINK_TOKENS).revokeOf(actor.tenantId, actor.userId, ['pwa-claim', 'web-login']);
  if (actor.pinned === true) return new Response(null, { status: 204 });
  const audience = actor.audience ?? DEFAULT_AUDIENCE;
  const originCookie = audienceCookie(ORIGIN_COOKIE, audience);
  const origin = await sessions.verify(readCookie(ctx.req, originCookie), { audience });
  if (origin !== null) await sessions.end(origin.id, 'signed-out', sessions.actorOf(origin));
  return withCookies(new Response(null, { status: 204 }), [sessions.clearCookie(audience), clearCookie(originCookie)]);
}

/** `POST /auth/totp/enroll`: a new TOTP secret for the signed-in user. */
export async function totpEnroll({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const auth = service(ctx);
  const user = await auth.users.find(actor.tenantId, actor.userId);
  const enrollment = await auth.totp.enroll(actor, user?.email ?? user?.displayName ?? actor.userId);
  return { secret: enrollment.secret, uri: enrollment.uri };
}

const totpInput = z.object({
  code: z.string().trim().optional(),
  recoveryCode: z.string().trim().optional(),
  trust: z.union([z.boolean(), z.literal('true'), z.literal('false')]).optional(),
});

/**
 * `POST /auth/totp/verify` `{ code | recoveryCode, trust? }`. With an open second-factor step, it
 * ends the sign-in. With a session and an unconfirmed enrollment, it confirms TOTP and gives the
 * recovery codes once.
 */
export async function totpVerify({ ctx, input }: HandlerArgs): Promise<Response> {
  const proof = parseInput(totpInput, input);
  const auth = service(ctx);
  const challenge = readCookie(ctx.req, SECOND_FACTOR_COOKIE);
  if (challenge !== undefined) {
    const done = await auth.completeSecondFactor(
      challenge,
      {
        ...(proof.code !== undefined ? { code: proof.code } : {}),
        ...(proof.recoveryCode !== undefined ? { recoveryCode: proof.recoveryCode } : {}),
        trust: proof.trust === true || proof.trust === 'true',
      },
      signInRequest(ctx),
    );
    const extra = done.trusted === undefined ? [] : [setCookie(TRUSTED_COOKIE, done.trusted.value, { maxAge: (done.trusted.expiresAt.getTime() - ctx.get(CLOCK).now()) / 1000 })];
    return withCookies(Response.json({ ...sessionBody(done.session), ...factsBody(done), ...tokenBody(done) }), [...(await outcomeCookies(ctx, done)), ...extra]);
  }
  const actor = await attachSession(ctx);
  if (actor === undefined) throw authError(401, 'auth.unauthenticated', 'Sign in first');
  if (proof.code === undefined) throw authError(400, 'auth.input.invalid', 'Field "code" is required');
  return Response.json({ recoveryCodes: await auth.confirmTotp(actor, proof.code) });
}

const impersonateInput = z.object({ userId: z.string().uuid() });

/** `POST /auth/impersonate` `{ userId }`: starts an impersonation; the real session waits in a cookie. */
export async function impersonateStart({ ctx, input }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  assertCookieActor(actor);
  const { userId } = parseInput(impersonateInput, input);
  const { token, session } = await service(ctx).impersonate(actor, userId, requestPlace(ctx));
  return withCookies(Response.json(sessionBody(session)), impersonationCookies(ctx, token, session));
}

/**
 * The cookies of a new impersonation: its token in the session cookie of its audience, and the
 * real user's session token of the request in the origin cookie of that audience, so that stop
 * can restore it.
 */
export function impersonationCookies(ctx: RequestContext, token: string, session: SessionInfo): string[] {
  const sessions = ctx.get(SESSIONS);
  const own = readCookie(ctx.req, sessions.cookieName(session.audience));
  const cookies = [sessions.cookie(token, session)];
  if (own !== undefined) {
    cookies.push(setCookie(audienceCookie(ORIGIN_COOKIE, session.audience), own, { maxAge: (session.expiresAt.getTime() - ctx.get(CLOCK).now()) / 1000 }));
  }
  return cookies;
}

/** `POST /auth/impersonate/stop`: ends the impersonation and restores the real user's session. */
export async function impersonateStop({ ctx }: HandlerArgs): Promise<Response> {
  return endImpersonation(ctx, actorOf(ctx));
}

/**
 * Ends the impersonation session of `actor`. The answer is `{ restored: true, ... }` with the real
 * user's session cookie from the origin cookie of the actor's audience, else `{ restored: false }`
 * and no session cookie.
 */
export async function endImpersonation(ctx: RequestContext, actor: SessionActor): Promise<Response> {
  const sessions = ctx.get(SESSIONS);
  await service(ctx).stopImpersonation(actor);
  const audience = actor.audience ?? DEFAULT_AUDIENCE;
  const originCookie = audienceCookie(ORIGIN_COOKIE, audience);
  const raw = readCookie(ctx.req, originCookie);
  const origin = await sessions.verify(raw, { audience });
  if (raw !== undefined && origin !== null && origin.userId === actor.impersonatorId) {
    return withCookies(Response.json({ restored: true, ...sessionBody(origin) }), [sessions.cookie(raw, origin), clearCookie(originCookie)]);
  }
  return withCookies(Response.json({ restored: false }), [sessions.clearCookie(audience), clearCookie(originCookie)]);
}

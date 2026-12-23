// The end-user routes of identities and links: start, peek and
// confirm. One planner feeds peek and confirm.
// No answer carries a provider subject, such as a Telegram id or a Google `sub`.
import { CACHE } from '@launchwrighthq/cache';
import { DB, TENANT_SCOPE } from '@launchwrighthq/db';
import type { HandlerArgs, HttpError, RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { identityUnlinked } from '../events.mts';
import { DEFAULT_AUDIENCE } from '../services/audiences.mts';
import { continuationBody, continuationInput } from '../services/continuation.mts';
import { authError, parseInput } from '../services/errors.mts';
import { attachSession } from '../services/guard.mts';
import { type LinkOutcome, type LinkPlan, linkRefused } from '../services/linker.mts';
import type { LinkTokenKind, LinkTokenRow } from '../services/link-tokens.mts';
import { requireStepUp } from '../services/second-factor.mts';
import type { SessionActor } from '../services/sessions.mts';
import { ACCOUNT_LINKER, AUTH, AUTH_ACTIVITY, LINK_TOKENS, USERS, VISITORS } from '../tokens.mts';
import { actorOf, signInRequest } from './handlers.mts';
import { handoffUrl } from './handoff-url.mts';

/** The token kinds that a peek and a confirm take. */
const CONFIRM_KINDS: readonly LinkTokenKind[] = ['connect', 'app-link', 'visitor-sign-in'];

/** `a***@example.com`: the first letter and the domain. */
export function maskEmail(email: string | null): string | null {
  if (email === null) return null;
  const at = email.indexOf('@');
  return at <= 0 ? null : `${email.slice(0, 1)}***${email.slice(at)}`;
}

/** The step-up of a sensitive route, with the config of `auth.secondFactor.stepUpMs`. */
export function stepUp(ctx: RequestContext, actor: SessionActor): Promise<void> {
  const auth = ctx.get(AUTH);
  return requireStepUp(ctx, actor, { factors: auth.factors, cache: () => ctx.get(CACHE) }, { holdMs: auth.config.secondFactor.stepUpMs });
}

/** `GET /auth/identities`: the linked providers of the user, with the email and dates. No subject. */
export async function listIdentities({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const rows = await ctx.get(USERS).identitiesOf(actor.tenantId, actor.userId);
  return {
    identities: rows.map((i) => ({
      provider: i.provider,
      email: i.email,
      emailVerified: i.emailVerified,
      createdAt: i.createdAt.toISOString(),
      lastUsedAt: i.lastUsedAt === null ? null : i.lastUsedAt.toISOString(),
    })),
  };
}

/**
 * `POST /auth/identities/:provider/unlink`: removes the identity of a provider after the step-up.
 * The last sign-in identity stays (409 `auth.identity.last`).
 */
export async function unlinkIdentity({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  await stepUp(ctx, actor);
  const provider = ctx.params.provider ?? '';
  await ctx.get(USERS).unlink(actor.tenantId, actor.userId, provider);
  await recordUnlink(ctx, actor.tenantId, actor.userId, provider, actor.sessionId);
  return new Response(null, { status: 204 });
}

/** Writes the `identity.unlinked` row and its kernel event in one transaction. */
export async function recordUnlink(ctx: RequestContext, tenantId: string, userId: string, provider: string, sessionId?: string): Promise<void> {
  const activity = ctx.get(AUTH_ACTIVITY);
  await ctx.get(DB).transaction(async (tx) => {
    await activity.record(tx, { tenantId, kind: 'identity.unlinked', at: ctx.get(CLOCK).date(), userId, sessionId: sessionId ?? null, detail: { provider } });
    await activity.emit(tx, identityUnlinked, { userId, provider }, tenantId);
  });
}

/** Verifies a method proof and links its identity to the session user. The OIDC callback and `link.confirm` call it. */
export async function linkWithMethod(ctx: RequestContext, actor: SessionActor, method: string, input: unknown): Promise<LinkOutcome> {
  const auth = ctx.get(AUTH);
  const identity = await auth.methods.method(method).verify(input, auth.context(signInRequest(ctx, method)));
  return ctx.get(ACCOUNT_LINKER).claim(actor.tenantId, actor.userId, identity, 'link', actor.userId, actor.sessionId);
}

const linkStartInput = z.object({ continuation: continuationInput.optional() });

/**
 * `POST /auth/link/:method/start`: starts a link of a provider to the session user.
 * - A redirect method (`google`, `telegram-oidc`): `{ redirect }` to its start with `?link=1`.
 * - A code method (`email-otp`): sends the code without a link (`{ sent }`); `link.confirm` with `{ method, input }` ends it.
 * - `telegram`: a `connect` token and `{ url }` of `auth.handoff.telegram`, for the Mini App to confirm.
 * - `app`: an `app-link` token and `{ url }` of `auth.handoff.app`.
 * With `onePerProvider`, a user who holds the provider gets 409 `auth.identity.provider`, and nothing
 * goes out. `telegram` and `app` take a `continuation` that the confirm answers. In the other methods
 * this browser ends the link, so they refuse one.
 */
export async function startLink({ ctx, input }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const method = ctx.params.method ?? '';
  const auth = ctx.get(AUTH);
  const { continuation } = parseInput(linkStartInput, input ?? {});
  if (method === 'telegram' || method === 'app') {
    if (method === 'telegram') await ctx.get(USERS).assertProviderFree(actor.tenantId, actor.userId, 'telegram');
    const urlOf = await handoffUrl(ctx, method);
    const kind = method === 'telegram' ? 'connect' : 'app-link';
    const { token, row } = await ctx.get(LINK_TOKENS).mint({ tenantId: actor.tenantId, kind, userId: actor.userId, audience: actor.audience ?? DEFAULT_AUDIENCE, intent: 'link', ...continuationBody(continuation) });
    return Response.json({ url: urlOf(token), expiresAt: row.expiresAt.toISOString() });
  }
  const driver = auth.methods.method(method);
  if (continuation !== undefined) throw authError(400, 'auth.input.invalid', `Field "continuation" works with telegram and app, not with "${method}"`);
  if (driver.provider !== undefined) await ctx.get(USERS).assertProviderFree(actor.tenantId, actor.userId, driver.provider);
  if (driver.supports('redirect')) {
    const base = ctx.route?.basePrefix ?? '/auth';
    return Response.json({ redirect: `${base}/oidc/${encodeURIComponent(method)}/start?link=1` });
  }
  if (method === 'magic-link' || !driver.supports('start')) throw authError(400, 'auth.link.method', `Method "${method}" cannot link an account`);
  const result = await auth.start(method, input, { ...signInRequest(ctx, method), codeOnly: true });
  return Response.json({ sent: result.sent === true }, { status: 202 });
}

/** The plan of a link token for the caller, from the caller's side. A token of another kind is unknown. */
async function tokenPlan(ctx: RequestContext, row: LinkTokenRow, actor: SessionActor | undefined): Promise<LinkPlan | { action: 'sign-in' }> {
  if (row.kind === 'visitor-sign-in') {
    if (actor === undefined) throw authError(401, 'auth.unauthenticated', 'Sign in first');
    return { action: 'sign-in' };
  }
  if (actor === undefined) throw authError(401, 'auth.unauthenticated', 'Sign in first');
  if (row.userId === null) throw invalidLink();
  return ctx.get(ACCOUNT_LINKER).planUsers(actor.tenantId, actor.userId, row.userId);
}

function invalidLink(): HttpError {
  return authError(404, 'auth.link-token.invalid', 'The link is not valid. Start again');
}

/** The action name of a plan from the caller's side: `merged` keeps the caller, `switched` moves the caller. */
function actionOf(plan: LinkPlan | { action: 'sign-in' }, callerId: string | undefined): string {
  if (plan.action !== 'fold') return plan.action === 'nothing' ? 'nothing' : plan.action;
  return plan.into === callerId ? 'merged' : 'switched';
}

/**
 * `GET /auth/link/peek?token=`: the plan of a link token for the caller, with the target account
 * (display name and masked email). It writes nothing, and one answer (404 `auth.link-token.invalid`)
 * stands for an unknown, expired and spent token.
 */
export async function peekLink({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const { token } = parseInput(z.object({ token: z.string().min(1) }), ctx.query);
  const tenantId = ctx.get(TENANT_SCOPE).tenantId;
  const row = await ctx.get(LINK_TOKENS).peek(tenantId, token, CONFIRM_KINDS);
  if (row === null) throw invalidLink();
  const actor = await attachSession(ctx);
  const plan = await tokenPlan(ctx, row, actor);
  const target = row.userId === null ? undefined : await ctx.get(USERS).find(tenantId, row.userId);
  return {
    action: actionOf(plan, actor?.userId),
    ...(plan.action === 'refuse' ? { reason: plan.reason } : {}),
    target: target === undefined ? null : { displayName: target.displayName, email: maskEmail(target.email) },
  };
}

const confirmInput = z.union([z.object({ token: z.string().min(1) }), z.object({ method: z.string().min(1), input: z.unknown() })]);

/**
 * `POST /auth/link/confirm` `{ token }` or `{ method, input }`: spends the token, then claims; or
 * verifies a method proof, then claims. Gives `{ action }`: `linked`, `nothing`, `merged`,
 * `switched` (the caller's session now belongs to the kept user), or `handed-off` (a visitor
 * sign-in: the waiting browser takes the session), and the `continuation` of the token. A refused plan gives 409 and spends nothing.
 */
export async function confirmLink({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const body = parseInput(confirmInput, input);
  if ('method' in body) {
    const done = await linkWithMethod(ctx, actor, body.method, body.input);
    return { action: done.action, userId: done.userId };
  }
  const tokens = ctx.get(LINK_TOKENS);
  const row = await tokens.peek(actor.tenantId, body.token, CONFIRM_KINDS);
  if (row === null) throw invalidLink();
  const plan = await tokenPlan(ctx, row, actor);
  if (plan.action === 'refuse') throw linkRefused(plan.reason);
  const spent = await tokens.spend(actor.tenantId, body.token, row.kind as LinkTokenKind);
  if (spent === null) throw invalidLink();
  if (plan.action === 'sign-in') {
    if (spent.visitorId === null) throw invalidLink();
    await ctx.get(VISITORS).setPending(actor.tenantId, spent.visitorId, actor.userId, { audience: actor.audience ?? DEFAULT_AUDIENCE, continuation: spent.continuation });
    return { action: 'handed-off', userId: actor.userId, ...continuationBody(spent.continuation) };
  }
  const done = await ctx.get(ACCOUNT_LINKER).run(actor.tenantId, actor.userId, plan, 'link', actor.userId, actor.sessionId, spent.continuation ?? undefined);
  return { action: done.action, userId: done.userId, ...continuationBody(spent.continuation) };
}

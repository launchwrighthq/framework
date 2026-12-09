// The end-user routes of the security page: the user's own activity,
// password reset and change, TOTP off, and invites.
import { TENANT_SCOPE } from '@launchwrighthq/db';
import type { HandlerArgs } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { withCookies } from '../services/cookies.mts';
import { authError, parseInput } from '../services/errors.mts';
import { routeAudience } from '../services/audiences.mts';
import { AUTH, AUTH_ACTIVITY, DEVICES, LINK_TOKENS, SESSIONS } from '../tokens.mts';
import { actorOf, signInRequest } from './handlers.mts';
import { maskEmail, stepUp } from './identities.mts';

const activityQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.string().datetime().optional() });

/** `GET /auth/activity?limit&before`: the user's own `auth_events`, newest first. */
export async function listActivity({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const q = parseInput(activityQuery, ctx.query);
  const rows = await ctx.get(AUTH_ACTIVITY).list(actor.tenantId, actor.userId, { limit: q.limit, ...(q.before !== undefined ? { before: new Date(q.before) } : {}) });
  return {
    events: rows.map((e) => ({ id: e.id, kind: e.kind, at: e.at.toISOString(), deviceId: e.deviceId, sessionId: e.sessionId, place: e.place, detail: e.detail })),
    timezone: await ctx.get(DEVICES).timezoneOf(actor.tenantId, actor.userId),
  };
}

// The password method checks the address, so a user name under `nameDomain` passes here.
const emailInput = z.object({ email: z.string().trim().min(1).max(254) });

/** `POST /auth/password/reset` `{ email }`: sends a reset link. Always 202, so the answer does not tell whether the account exists. */
export async function requestPasswordReset({ ctx, input }: HandlerArgs): Promise<Response> {
  const { email } = parseInput(emailInput, input);
  await ctx.get(AUTH).requestPasswordReset(email, signInRequest(ctx));
  return Response.json({ sent: true }, { status: 202 });
}

const resetInput = z.object({ token: z.string().min(1), password: z.string().min(1).max(1024) });

/** `POST /auth/password/reset/confirm` `{ token, password }`: sets the password and ends every session of the user. */
export async function confirmPasswordReset({ ctx, input }: HandlerArgs): Promise<Response> {
  const { token, password } = parseInput(resetInput, input);
  await ctx.get(AUTH).confirmPasswordReset(ctx.get(TENANT_SCOPE).tenantId, token, password);
  return withCookies(new Response(null, { status: 204 }), [ctx.get(SESSIONS).clearCookie(routeAudience(ctx.route))]);
}

/**
 * `POST /auth/password/change` `{ password }`: sets the password of the session user after the
 * step-up, and ends every other session as `password-changed`.
 */
export async function changePassword({ ctx, input }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  const { password } = parseInput(z.object({ password: z.string().min(1).max(1024) }), input);
  await stepUp(ctx, actor);
  await ctx.get(AUTH).setPassword(actor, actor.userId, password);
  await ctx.get(SESSIONS).endAll(actor.tenantId, actor.userId, 'password-changed', actor, actor.sessionId);
  return new Response(null, { status: 204 });
}

/** `POST /auth/totp/disable`: turns TOTP off after the step-up. */
export async function disableTotp({ ctx }: HandlerArgs): Promise<Response> {
  const actor = actorOf(ctx);
  await stepUp(ctx, actor);
  await ctx.get(AUTH).disableTotp(actor);
  return new Response(null, { status: 204 });
}

/**
 * `GET /auth/invites/peek?token=`: the masked email of a live invite, for the accept page. One
 * answer (404 `auth.invite.invalid`) stands for an unknown, expired and spent invite.
 */
export async function peekInvite({ ctx }: HandlerArgs): Promise<Record<string, unknown>> {
  const { token } = parseInput(z.object({ token: z.string().min(1) }), ctx.query);
  const row = await ctx.get(LINK_TOKENS).peek(ctx.get(TENANT_SCOPE).tenantId, token, 'invite');
  if (row === null) throw authError(404, 'auth.invite.invalid', 'The invite is not valid');
  return { email: maskEmail(String(row.continuation?.email ?? '')), expiresAt: row.expiresAt.toISOString() };
}

/** `POST /auth/invites/accept` `{ token }`: accepts an invite for the session user. Gives `{ roleId }`. */
export async function acceptInvite({ ctx, input }: HandlerArgs): Promise<Record<string, unknown>> {
  const actor = actorOf(ctx);
  const { token } = parseInput(z.object({ token: z.string().min(1) }), input);
  return ctx.get(AUTH).acceptInvite(actor, token);
}

// Impersonation from the console: start as another user of the tenant, and stop back to the real user.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { z } from '@launchwrighthq/kernel';
import { assertCookieActor, endImpersonation, impersonationCookies } from '../../http/handlers.mts';
import { authError } from '../../services/errors.mts';
import { attachSession, sessionActorOf } from '../../services/guard.mts';
import { requestPlace } from '../../services/request.mts';
import { AUTH } from '../../tokens.mts';
import { sessionSchema, sessionView, withBody } from './sessions.mts';

export const stopImpersonationSchema = z.object({
  /** True: the real user's session is back in the session cookie. */
  restored: z.boolean(),
  sessionId: z.string().optional(),
  userId: z.string().optional(),
});
export type StopImpersonationView = z.infer<typeof stopImpersonationSchema>;

/**
 * Starts an impersonation of `userId` through `AuthService.impersonate`, which checks
 * `auth.impersonate`, refuses an escalation and writes the audit row. The answer sets the
 * impersonation session cookie and keeps the operator's session in the origin cookie, as
 * `POST /auth/impersonate` does. It needs a browser session: another actor gets 403.
 */
export const startImpersonation = endpoint({
  summary: 'Start an impersonation of a user',
  tags: ['console'],
  input: z.object({ userId: z.string().uuid() }),
  output: sessionSchema,
  permission: 'auth.impersonate',
  async handle({ input, ctx }) {
    const own = sessionActorOf(ctx);
    if (own !== undefined) assertCookieActor(own);
    const actor = own ?? rbacActor(ctx);
    if (actor.via !== 'session') throw authError(403, 'auth.impersonate.session', 'An impersonation needs a browser session');
    const auth = ctx.get(AUTH);
    const { token, session } = await auth.impersonate(actor, input.userId, requestPlace(ctx));
    return withBody({ ...sessionView(session, ctx), current: true }, impersonationCookies(ctx, token, session));
  },
});

/**
 * Ends the impersonation of the request's session through `AuthService.stopImpersonation`, which
 * writes the audit row, and restores the real user's session from the origin cookie. No leaf: the
 * actor is the impersonated user, who may not hold a console leaf. A request without a live
 * session gives 401 `auth.unauthenticated`; a session that is not an impersonation gives 409.
 */
export const stopImpersonation = endpoint({
  summary: 'Stop the impersonation',
  tags: ['console'],
  output: stopImpersonationSchema,
  permission: null,
  async handle({ ctx }) {
    const actor = await attachSession(ctx);
    if (actor === undefined) throw authError(401, 'auth.unauthenticated', 'Sign in first');
    return (await endImpersonation(ctx, actor)) as unknown as StopImpersonationView;
  },
});

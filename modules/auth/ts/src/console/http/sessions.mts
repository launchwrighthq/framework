// The sessions of the console: the live sessions the operator may see, and revoke.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { pageInput } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { withCookies } from '../../services/cookies.mts';
import { authError } from '../../services/errors.mts';
import { sessionActorOf } from '../../services/guard.mts';
import type { SessionInfo } from '../../services/sessions.mts';
import { SESSIONS } from '../../tokens.mts';

export const sessionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  kind: z.enum(['user', 'impersonation', 'login-as']),
  /** The real user of an impersonation session, and the operator of a `login-as` session. */
  impersonatorId: z.string().nullable(),
  method: z.string(),
  device: z.string().nullable(),
  ip: z.string().nullable(),
  country: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  /** True for the session of the request. */
  current: z.boolean(),
  /** The session audience: `default`, or a name of `auth.sessions.audiences`. */
  audience: z.string(),
});
export type SessionView = z.infer<typeof sessionSchema>;

/**
 * A JSON answer of `body` with `Set-Cookie` headers. `endpoint()` sends a `Response` as it is, and
 * the output schema of the endpoint still documents `body`, so the type stays `T`.
 */
export function withBody<T>(body: T, cookies: ReadonlyArray<string | undefined>): T {
  return withCookies(Response.json(body), cookies) as unknown as T;
}

/** The wire form of a session. `current` compares it with the session of the request. */
export function sessionView(s: SessionInfo, ctx: RequestContext): SessionView {
  return {
    id: s.id,
    userId: s.userId,
    kind: s.kind,
    impersonatorId: s.impersonatorId,
    method: s.method,
    device: s.place.device ?? null,
    ip: s.place.ip ?? null,
    country: s.place.country ?? null,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    current: s.id === sessionActorOf(ctx)?.sessionId,
    audience: s.audience,
  };
}

/**
 * The live sessions of the actor's tenant, last active first. With `auth.revoke` the operator sees
 * every session, else only their own (rule of `SessionService.listFor`). `userId` narrows the list.
 */
export const listSessions = endpoint({
  summary: 'List the live sessions of the tenant',
  tags: ['console'],
  input: z.object({
    userId: z.string().uuid().optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(sessionSchema), total: z.number().int() }),
  permission: 'console.enter',
  async handle({ input, ctx }) {
    const { rows, total } = await ctx.get(SESSIONS).listFor(rbacActor(ctx), {
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      page: input.page,
      pageSize: input.pageSize,
    });
    return { rows: rows.map((s) => sessionView(s, ctx)), total };
  },
});

/**
 * Revokes one session through `SessionService.revoke`: the operator's own session, or any session
 * of the tenant with `auth.revoke` (else 404 `auth.session.unknown`). A session of another tenant
 * gives the same 404. A session of a user who holds a leaf that the operator does not hold (in the
 * tenant, globally or in another tenant) gives 403 `auth.session.forbidden`. The service writes
 * the audit row. A revoke of the session of the request
 * also clears the session cookie.
 */
export const revokeSession = endpoint({
  summary: 'Revoke a session',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: sessionSchema,
  permission: 'console.enter',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const sessions = ctx.get(SESSIONS);
    const found = await sessions.get(input.id);
    if (found === null || found.tenantId !== actor.tenantId) throw authError(404, 'auth.session.unknown', 'The session does not exist');
    const view = sessionView(await sessions.revoke(found.id, actor), ctx);
    return view.current ? withBody(view, [sessions.clearCookie(found.audience)]) : view;
  },
});

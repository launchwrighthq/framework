// The routes of the partner console that only a partner session has: `me`, the sessions of the
// signed-in person, and the saved preferences. An operator route has none of them.
import { endpoint } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { CONSOLE_SESSIONS, SESSIONS, sessions } from '@launchwrighthq/auth';
import { CONSOLE_PREFERENCES, type ConsoleInfo, meSchema, PREFERENCE_KEY, preferenceSchema, refusing } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { type Actor, z } from '@launchwrighthq/kernel';
import { and, eq, ne, type SQL } from 'drizzle-orm';
import type { PartnerPrincipal } from '../../services/access.mts';
import { partnerError } from '../../services/errors.mts';
import { PARTNER_KIND } from '../../services/partners.mts';
import { PARTNERS } from '../../tokens.mts';
import { partnerPrincipal } from '../services/kind.mts';

type Found = NonNullable<ReturnType<typeof partnerPrincipal>>;

/** The partner session of the request, or 401. */
function requireSession(ctx: RequestContext): Found {
  const found = partnerPrincipal(ctx);
  if (found === undefined) throw new HttpError(401, 'auth.required', 'Authentication is required.');
  return found;
}

const gate = (ctx: RequestContext): void => void requireSession(ctx);

/** The actor of a session write: the signed-in person, with the operator of a Log in as session. */
function sessionActor({ actor, principal }: Found): Actor {
  return { userId: actor.userId, tenantId: actor.tenantId, via: 'session', ...(principal.operatorId !== null ? { impersonatorId: principal.operatorId } : {}) };
}

/** The footer role: `owner`, `member`, or `owner, Log in as`. */
const roleLabel = (p: PartnerPrincipal): string => (p.operatorId !== null ? 'owner, Log in as' : p.role);

/** `GET /v1/partner-console/me`: the `me` answer of the console shell for a partner session. */
export function partnerMeEndpoint(info: ConsoleInfo) {
  return endpoint({
    summary: 'The signed-in person of the partner console',
    tags: [PARTNER_KIND],
    output: meSchema,
    permission: null,
    gate,
    async handle({ ctx }) {
      const { actor, principal } = requireSession(ctx);
      const ids = [actor.userId, ...(principal.operatorId !== null ? [principal.operatorId] : [])];
      const people = await ctx.get(PARTNERS).people(actor.tenantId, ids);
      const self = people.get(actor.userId);
      const operator = principal.operatorId !== null ? people.get(principal.operatorId) : undefined;
      return {
        actor: { userId: actor.userId, tenantId: actor.tenantId, via: 'session', impersonatorId: principal.operatorId },
        permissions: [...principal.leaves].sort(),
        tenant: { id: actor.tenantId },
        environment: info.environment,
        version: info.version,
        release: info.release,
        modules: info.modules,
        operator: { name: self?.name ?? null, email: self?.email ?? null, role: roleLabel(principal) },
        kind: PARTNER_KIND,
        features: principal.features,
        ...(principal.operatorId !== null ? { loginAs: { org: principal.name, operator: operator?.name ?? operator?.email ?? null } } : {}),
      };
    },
  });
}

export const sessionSchema = z.object({
  id: z.string(),
  device: z.string().nullable(),
  place: z.string().nullable(),
  timezone: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  /** True for the session of this request. */
  current: z.boolean(),
});
export type PartnerSessionView = z.infer<typeof sessionSchema>;

/** `GET /v1/partner-console/sessions`: the live partner sessions of the signed-in person. A Log in as session is not listed. */
export const listSessions = endpoint({
  summary: 'List the partner console sessions of the signed-in person',
  tags: [PARTNER_KIND],
  output: z.object({ rows: z.array(sessionSchema) }),
  permission: null,
  gate,
  async handle({ ctx }) {
    const { actor } = requireSession(ctx);
    const rows = await ctx.get(CONSOLE_SESSIONS).list({ tenantId: actor.tenantId, consoleKind: PARTNER_KIND, userId: actor.userId });
    return {
      rows: rows.map((s) => {
        const place = s.lastPlace ?? s.place;
        const where = [place.city, place.country].filter((p): p is string => p !== undefined && p !== '').join(', ');
        return {
          id: s.id,
          device: place.device ?? null,
          place: where === '' ? null : where,
          timezone: place.timezone ?? null,
          createdAt: s.createdAt.toISOString(),
          lastSeenAt: s.lastSeenAt.toISOString(),
          current: s.id === actor.sessionId,
        };
      }),
    };
  },
});

/** `POST /v1/partner-console/sessions/:id/sign-out`: ends one other partner session of the signed-in person. */
export const signOutSession = endpoint({
  summary: 'Sign out one other partner console session',
  tags: [PARTNER_KIND],
  input: z.object({ id: z.uuid() }),
  output: z.object({ id: z.string() }),
  permission: null,
  gate,
  async handle({ ctx, input }) {
    const found = requireSession(ctx);
    const { actor } = found;
    if (input.id === actor.sessionId) throw partnerError(409, 'partners.session.current', 'This device signs out from the sidebar footer.');
    const own = await ctx.get(CONSOLE_SESSIONS).list({ tenantId: actor.tenantId, consoleKind: PARTNER_KIND, userId: actor.userId });
    if (!own.some((s) => s.id === input.id)) throw partnerError(404, 'partners.session.unknown', 'The session ended already.');
    await ctx.get(SESSIONS).end(input.id, 'signed-out', sessionActor(found));
    return { id: input.id };
  },
});

/** `POST /v1/partner-console/sessions/sign-out-others`: ends every other partner session of the signed-in person. */
export const signOutOthers = endpoint({
  summary: 'Sign out every other partner console session',
  tags: [PARTNER_KIND],
  output: z.object({ ended: z.number().int() }),
  permission: null,
  gate,
  async handle({ ctx }) {
    const found = requireSession(ctx);
    const { actor } = found;
    const where = and(
      eq(sessions.tenantId, actor.tenantId),
      eq(sessions.consoleKind, PARTNER_KIND),
      eq(sessions.userId, actor.userId),
      ne(sessions.id, actor.sessionId),
      ne(sessions.kind, 'login-as'),
    ) as SQL;
    const ended = await ctx.get(DB).transaction(async (tx) => {
      const out = await ctx.get(SESSIONS).endWhere(tx, where, 'signed-out-elsewhere', { actorId: actor.userId });
      await ctx.get(AUDIT).record(
        { actor: sessionActor(found), action: 'partners.sessions.sign-out-others', entity: 'user', entityId: actor.userId, before: null, after: { ended: out.length }, tenantId: actor.tenantId },
        { tx },
      );
      return out.length;
    });
    return { ended };
  },
});

const key = z.string().regex(PREFERENCE_KEY, 'Use lower case letters, digits and . _ : -, at most 128 characters');

/** `GET /v1/partner-console/preferences/:key`: a saved layout or setting of the signed-in person. */
export const getPreference = endpoint({
  summary: 'Read a saved partner console preference',
  tags: [PARTNER_KIND],
  input: z.object({ key }),
  output: preferenceSchema,
  permission: null,
  gate,
  async handle({ ctx, input }) {
    const { actor } = requireSession(ctx);
    return { key: input.key, value: await ctx.get(CONSOLE_PREFERENCES).get(actor, input.key) };
  },
});

/** `PUT /v1/partner-console/preferences/:key`: saves a layout or a setting of the signed-in person. */
export const putPreference = endpoint({
  summary: 'Save a partner console preference',
  tags: [PARTNER_KIND],
  input: z.object({ key, value: z.unknown() }),
  output: preferenceSchema,
  permission: null,
  gate,
  async handle({ ctx, input }) {
    const { actor } = requireSession(ctx);
    await refusing(() => ctx.get(CONSOLE_PREFERENCES).put(actor, input.key, input.value ?? null));
    return { key: input.key, value: input.value ?? null };
  },
});

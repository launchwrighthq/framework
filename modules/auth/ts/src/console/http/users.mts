// The users of the console: a paged list and one user with identities and a sessions summary.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { pageInput } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { authError } from '../../services/errors.mts';
import type { Identity, User } from '../../services/users.mts';
import { SESSIONS, USER_LIST_FILTERS, USERS } from '../../tokens.mts';

export const userSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string(),
  locale: z.string(),
  status: z.string(),
  createdAt: z.string(),
});
export type UserView = z.infer<typeof userSchema>;

/** An identity without its secret. */
export const identitySchema = z.object({
  id: z.string(),
  provider: z.string(),
  subject: z.string(),
  email: z.string().nullable(),
  emailVerified: z.boolean(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type IdentityView = z.infer<typeof identitySchema>;

export const userDetailSchema = userSchema.extend({
  identities: z.array(identitySchema),
  /** The count of live sessions and the last activity. The list of sessions needs `auth.revoke`. */
  sessions: z.object({ live: z.number().int(), lastSeenAt: z.string().nullable() }),
});
export type UserDetailView = z.infer<typeof userDetailSchema>;

function userView(u: User): UserView {
  return { id: u.id, email: u.email, displayName: u.displayName, locale: u.locale, status: u.status, createdAt: u.createdAt.toISOString() };
}

function identityView(i: Identity): IdentityView {
  return {
    id: i.id,
    provider: i.provider,
    subject: i.subject,
    email: i.email,
    emailVerified: i.emailVerified,
    createdAt: i.createdAt.toISOString(),
    lastUsedAt: i.lastUsedAt === null ? null : i.lastUsedAt.toISOString(),
  };
}

/**
 * The users of the actor's tenant, newest first. `q` matches a whole user id or Telegram user id,
 * or a part of the email or the display name, with or without a leading `@`. Each filter of
 * `USER_LIST_FILTERS` reads its own query key.
 */
export const listUsers = endpoint({
  summary: 'List the users of the tenant',
  tags: ['console'],
  input: z
    .object({
      q: z.string().trim().max(200).optional(),
      ...pageInput().shape,
    })
    .catchall(z.unknown()),
  output: z.object({ rows: z.array(userSchema), total: z.number().int() }),
  permission: 'users.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const filters = ctx.container.has(USER_LIST_FILTERS) ? ctx.get(USER_LIST_FILTERS).queryOf(input, { tenantId }) : {};
    const { rows, total } = await ctx.get(USERS).page(tenantId, {
      ...(input.q ? { q: input.q } : {}),
      ...filters,
      page: input.page,
      pageSize: input.pageSize,
    });
    return { rows: rows.map(userView), total };
  },
});

/** One user of the actor's tenant. A user of another tenant gives 404 `auth.user.unknown`. */
export const getUser = endpoint({
  summary: 'Read one user with identities and a sessions summary',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: userDetailSchema,
  permission: 'users.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const users = ctx.get(USERS);
    const user = await users.find(tenantId, input.id);
    if (user === undefined) throw authError(404, 'auth.user.unknown', 'The user does not exist');
    const [identities, live] = await Promise.all([users.identitiesOf(tenantId, user.id), ctx.get(SESSIONS).list(tenantId, user.id)]);
    const last = live[0]?.lastSeenAt;
    return {
      ...userView(user),
      identities: identities.map(identityView),
      sessions: { live: live.length, lastSeenAt: last === undefined ? null : last.toISOString() },
    };
  },
});

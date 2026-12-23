// The console endpoints of accounts across devices: a user's
// devices and events, sign a user out, merge two users with a dry run, the merge ledger, operator
// unlink, and invites.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { pageInput } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { OWNER_ROLE_ID } from '@launchwrighthq/rbac';
import { authError } from '../../services/errors.mts';
import type { MergeRow } from '../../services/merger.mts';
import { ACCOUNT_MERGER, AUTH, AUTH_ACTIVITY, DEVICES, LINK_TOKENS, SESSIONS, USERS } from '../../tokens.mts';
import { recordUnlink } from '../../http/identities.mts';

const place = z.record(z.string(), z.unknown());
/** The reason an operator gives for a mutation. It goes to the `reason` column of the audit row. */
const reason = z.string().trim().min(1).max(500).optional();

/** Writes the audit row of an operator mutation, with the reason when the operator gave one. */
export async function audit(ctx: RequestContext, row: { action: string; entity: string; entityId: string; after: unknown; meta?: Record<string, unknown>; reason?: string | undefined }): Promise<void> {
  const actor = rbacActor(ctx);
  await ctx.get(AUDIT).record({
    actor,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    before: null,
    after: row.after,
    tenantId: actor.tenantId,
    ...(row.meta === undefined ? {} : { meta: row.meta }),
    ...(row.reason === undefined ? {} : { reason: row.reason }),
  });
}

export const deviceSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  surface: z.string(),
  browser: z.string().nullable(),
  os: z.string().nullable(),
  form: z.string(),
  appVersion: z.string().nullable(),
  timezone: z.string().nullable(),
  lastPlace: place,
  sessionCount: z.number().int(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
});
export type DeviceView = z.infer<typeof deviceSchema>;

export const authEventSchema = z.object({
  id: z.string(),
  kind: z.string(),
  at: z.string(),
  sessionId: z.string().nullable(),
  deviceId: z.string().nullable(),
  place,
  detail: z.record(z.string(), z.unknown()),
});
export type AuthEventView = z.infer<typeof authEventSchema>;

export const mergeSchema = z.object({
  id: z.string(),
  fromUserId: z.string(),
  intoUserId: z.string(),
  origin: z.string(),
  actor: z.string(),
  state: z.string(),
  stepsDone: z.array(z.string()),
  hooks: z.array(z.string()),
  error: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type MergeView = z.infer<typeof mergeSchema>;

function mergeView(m: MergeRow): MergeView {
  return {
    id: m.id,
    fromUserId: m.fromUserId,
    intoUserId: m.intoUserId,
    origin: m.origin,
    actor: m.actor,
    state: m.state,
    stepsDone: m.stepsDone,
    hooks: m.plan.hooks,
    error: m.error,
    startedAt: m.startedAt.toISOString(),
    finishedAt: m.finishedAt === null ? null : m.finishedAt.toISOString(),
  };
}

/** The user of the operator's tenant, or 404 `auth.user.unknown`. */
export async function userOf(ctx: RequestContext, id: string): Promise<void> {
  if ((await ctx.get(USERS).find(rbacActor(ctx).tenantId, id)) === undefined) throw authError(404, 'auth.user.unknown', 'The user does not exist');
}

/** The devices of a user that the user did not forget. */
export const listUserDevices = endpoint({
  summary: 'List the devices of a user',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ rows: z.array(deviceSchema), timezone: z.string() }),
  permission: 'users.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    await userOf(ctx, input.id);
    const devices = ctx.get(DEVICES);
    const rows = await devices.list(tenantId, input.id);
    return {
      rows: rows.map((d) => ({
        id: d.id,
        name: d.name,
        surface: d.surface,
        browser: d.browser,
        os: d.os,
        form: d.form,
        appVersion: d.appVersion,
        timezone: d.timezone,
        lastPlace: d.lastPlace as Record<string, unknown>,
        sessionCount: d.sessionCount,
        firstSeenAt: d.firstSeenAt.toISOString(),
        lastSeenAt: d.lastSeenAt.toISOString(),
      })),
      timezone: await devices.timezoneOf(tenantId, input.id),
    };
  },
});

/** The `auth_events` of a user, newest first. */
export const listUserEvents = endpoint({
  summary: 'List the auth events of a user',
  tags: ['console'],
  input: z.object({ id: z.string().uuid(), limit: z.number().int().min(1).max(200).default(50) }),
  output: z.object({ rows: z.array(authEventSchema) }),
  permission: 'users.read',
  async handle({ input, ctx }) {
    await userOf(ctx, input.id);
    const rows = await ctx.get(AUTH_ACTIVITY).list(rbacActor(ctx).tenantId, input.id, { limit: input.limit });
    return {
      rows: rows.map((e) => ({ id: e.id, kind: e.kind, at: e.at.toISOString(), sessionId: e.sessionId, deviceId: e.deviceId, place: e.place as Record<string, unknown>, detail: e.detail })),
    };
  },
});

/** Ends every session of a user with reason `operator`. The rule of `SessionService.endAll` applies. */
export const signOutUser = endpoint({
  summary: 'Sign a user out everywhere',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ ended: z.number().int() }),
  permission: 'auth.revoke',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await userOf(ctx, input.id);
    return { ended: await ctx.get(SESSIONS).endAll(actor.tenantId, input.id, 'operator', actor) };
  },
});

/**
 * Merges `from` into `into`. With `dryRun`, it gives the plan of `AccountMerger.decide` (the
 * weights, the hooks, or the refusal) and writes nothing. An operator merge runs even when the
 * weights would keep the other user, and refuses only on a hook or provider refusal.
 */
export const mergeUsers = endpoint({
  summary: 'Merge two users',
  tags: ['console'],
  input: z.object({ from: z.string().uuid(), into: z.string().uuid(), dryRun: z.boolean().default(false), reason }),
  output: z.object({
    plan: z.object({ action: z.string(), reason: z.string().optional(), module: z.string().optional(), weights: z.record(z.string(), z.number()).optional(), hooks: z.array(z.string()).optional() }),
    merge: mergeSchema.nullable(),
  }),
  permission: 'auth.merge',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await userOf(ctx, input.from);
    await userOf(ctx, input.into);
    const merger = ctx.get(ACCOUNT_MERGER);
    const plan = await merger.decide(actor.tenantId, input.from, input.into, input.into);
    if (input.dryRun) return { plan, merge: null };
    if (plan.action === 'refuse') throw authError(409, 'auth.merge.refused', `These users cannot merge (${plan.module}: ${plan.reason})`);
    const row = await merger.merge({ tenantId: actor.tenantId, from: input.from, into: input.into, origin: 'console', actor: actor.userId, weights: plan.weights });
    await audit(ctx, { action: 'auth.merge', entity: 'merge', entityId: row.id, after: { from: row.fromUserId, into: row.intoUserId, state: row.state }, reason: input.reason });
    return { plan, merge: mergeView(row) };
  },
});

/** The merge ledger of the tenant, newest first. `userId` narrows it to the merges of one user. */
export const listMerges = endpoint({
  summary: 'List the account merges',
  tags: ['console'],
  input: z.object({ userId: z.string().uuid().optional(), ...pageInput().shape }),
  output: z.object({ rows: z.array(mergeSchema) }),
  permission: 'auth.merge',
  async handle({ input, ctx }) {
    const rows = await ctx.get(ACCOUNT_MERGER).list(rbacActor(ctx).tenantId, {
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      page: input.page,
      pageSize: input.pageSize,
    });
    return { rows: rows.map(mergeView) };
  },
});

/** One merge with its steps. */
export const getMerge = endpoint({
  summary: 'Read one account merge',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: mergeSchema,
  permission: 'auth.merge',
  async handle({ input, ctx }) {
    const row = await ctx.get(ACCOUNT_MERGER).get(rbacActor(ctx).tenantId, input.id);
    if (row === undefined) throw authError(404, 'auth.merge.unknown', 'The merge does not exist');
    return mergeView(row);
  },
});

/** Resumes a failed merge from its last done step, and writes the audit row `auth.merge.resume`. */
export const resumeMerge = endpoint({
  summary: 'Resume a failed account merge',
  tags: ['console'],
  input: z.object({ id: z.string().uuid(), reason }),
  output: mergeSchema,
  permission: 'auth.merge',
  async handle({ input, ctx }) {
    const row = await ctx.get(ACCOUNT_MERGER).resume(rbacActor(ctx).tenantId, input.id);
    await audit(ctx, { action: 'auth.merge.resume', entity: 'merge', entityId: row.id, after: { state: row.state, stepsDone: row.stepsDone }, reason: input.reason });
    return mergeView(row);
  },
});

/**
 * Removes one identity of a user, and writes the audit row `auth.identity.unlink`. The last sign-in
 * identity stays (409 `auth.identity.last`).
 */
export const unlinkIdentity = endpoint({
  summary: 'Remove an identity of a user',
  tags: ['console'],
  input: z.object({ id: z.string().uuid(), reason }),
  output: z.object({ userId: z.string(), provider: z.string() }),
  permission: 'auth.identities.write',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const users = ctx.get(USERS);
    const identity = await users.identity(tenantId, input.id);
    if (identity === undefined) throw authError(404, 'auth.identity.unknown', 'The identity does not exist');
    await users.unlink(tenantId, identity.userId, identity.provider, { id: identity.id });
    await recordUnlink(ctx, tenantId, identity.userId, identity.provider);
    await audit(ctx, { action: 'auth.identity.unlink', entity: 'identity', entityId: identity.id, after: null, meta: { userId: identity.userId, provider: identity.provider }, reason: input.reason });
    return { userId: identity.userId, provider: identity.provider };
  },
});

export const inviteSchema = z.object({ id: z.string(), email: z.string(), roleId: z.string().nullable(), createdAt: z.string(), expiresAt: z.string() });
export type InviteView = z.infer<typeof inviteSchema>;

/** Invites an email to the tenant, with an optional role that the inviter holds every leaf of. The mail carries the one-time link. */
export const createInvite = endpoint({
  summary: 'Invite an email to the tenant',
  tags: ['console'],
  input: z.object({ email: z.string().trim().email().max(254), roleId: z.union([z.string().uuid(), z.literal(OWNER_ROLE_ID)]).optional() }),
  output: z.object({ id: z.string(), expiresAt: z.string() }),
  permission: 'auth.invite',
  async handle({ input, ctx }) {
    const origin = ctx.get(AUTH).config.baseUrl?.replace(/\/+$/, '') ?? ctx.url.origin;
    const made = await ctx.get(AUTH).invite(rbacActor(ctx), { email: input.email, ...(input.roleId !== undefined ? { roleId: input.roleId } : {}) }, origin, ctx.locale);
    return { id: made.id, expiresAt: made.expiresAt.toISOString() };
  },
});

/** The live invites of the tenant, newest first. */
export const listInvites = endpoint({
  summary: 'List the open invites',
  tags: ['console'],
  input: z.object({}),
  output: z.object({ rows: z.array(inviteSchema) }),
  permission: 'auth.invite',
  async handle({ ctx }) {
    const rows = await ctx.get(LINK_TOKENS).list(rbacActor(ctx).tenantId, 'invite');
    return {
      rows: rows.map((r) => ({
        id: r.id,
        email: String(r.continuation?.email ?? ''),
        roleId: typeof r.continuation?.roleId === 'string' ? r.continuation.roleId : null,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
      })),
    };
  },
});

/** Revokes an open invite, so its link stops working. */
export const revokeInvite = endpoint({
  summary: 'Revoke an invite',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ revoked: z.boolean() }),
  permission: 'auth.invite',
  async handle({ input, ctx }) {
    const revoked = await ctx.get(LINK_TOKENS).revoke(rbacActor(ctx).tenantId, input.id, 'invite');
    if (!revoked) throw authError(404, 'auth.invite.unknown', 'The invite does not exist');
    return { revoked };
  },
});

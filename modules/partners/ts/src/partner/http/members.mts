// The twin routes of the Members page: one handler for the member at `/v1/partner-console/members`
// and for the operator at `/v1/console/partners/:slug/members`.
import { twinEndpoints } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import type { RosterRow } from '../../services/members.mts';
import { PARTNER_LEAVES, PARTNER_MEMBERS } from '../../tokens.mts';
import { granterOf, type PartnerOrg, partnerRow } from '../services/kind.mts';

const twin = twinEndpoints<PartnerOrg>();

export const rosterRowSchema = z.object({
  /** The member row id, or `owner` for the owner. */
  id: z.string(),
  userId: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  owner: z.boolean(),
  permissions: z.array(z.string()),
  addedAt: z.string(),
  lastSeenAt: z.string().nullable(),
});
export type RosterRowView = z.infer<typeof rosterRowSchema>;

export const rosterSchema = z.object({
  rows: z.array(rosterRowSchema),
  /** Every leaf of the partner console, in sidebar order. */
  leaves: z.array(z.string()),
  /** The leaves of the caller: what the caller may grant. */
  held: z.array(z.string()),
});
export type RosterView = z.infer<typeof rosterSchema>;

export const addedSchema = z.object({
  row: rosterRowSchema,
  /** The one-time 4 h sign-in link of the new member, or null when the console has no host. */
  loginUrl: z.string().nullable(),
  expiresAt: z.string(),
});
export type AddedMemberView = z.infer<typeof addedSchema>;

export const rosterRowView = (r: RosterRow): RosterRowView => ({
  id: r.id,
  userId: r.userId,
  name: r.name,
  email: r.email,
  owner: r.owner,
  permissions: r.permissions,
  addedAt: r.addedAt.toISOString(),
  lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
});

const permissions = z.array(z.string().min(1).max(64)).max(200);

export const listMembers = twin({
  id: 'members.list',
  summary: 'List the owner and the members of the partner',
  output: rosterSchema,
  async handle({ ctx, scope }) {
    const rows = await ctx.get(PARTNER_MEMBERS).list(await partnerRow(ctx, scope));
    return { rows: rows.map(rosterRowView), leaves: [...ctx.get(PARTNER_LEAVES).all()], held: ctx.get(PARTNER_LEAVES).setOf([...scope.permissions]) };
  },
});

export const addMember = twin({
  id: 'members.add',
  method: 'POST',
  summary: 'Add a member with the leaves that the caller holds',
  input: z.object({ account: z.string().trim().min(1).max(320), permissions }),
  output: addedSchema,
  async handle({ ctx, scope, input }) {
    const out = await ctx.get(PARTNER_MEMBERS).add(await partnerRow(ctx, scope), input, granterOf(scope));
    return { row: rosterRowView(out.row), loginUrl: out.link.url, expiresAt: out.link.expiresAt.toISOString() };
  },
});

export const updateMember = twin({
  id: 'members.update',
  method: 'PUT',
  summary: 'Change the leaves of a member',
  input: z.object({ id: z.uuid(), permissions }),
  output: rosterRowSchema,
  async handle({ ctx, scope, input }) {
    return rosterRowView(await ctx.get(PARTNER_MEMBERS).setPermissions(await partnerRow(ctx, scope), input.id, input.permissions, granterOf(scope)));
  },
});

export const removeMember = twin({
  id: 'members.remove',
  method: 'DELETE',
  summary: 'Remove a member; its partner sessions and credentials end at once',
  input: z.object({ id: z.uuid() }),
  output: z.object({ userId: z.string() }),
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_MEMBERS).remove(await partnerRow(ctx, scope), input.id, granterOf(scope));
  },
});

// The admins page: users that hold a role in the tenant, and role assignment.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { pageInput } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { refusing } from '../services/refusals.mts';
import { listAdmins } from '../services/roles.mts';
import { adminSchema } from '../services/wire.mts';

export const listAdminsEndpoint = endpoint({
  summary: 'List the users that hold a role',
  tags: ['console'],
  input: z.object({
    q: z.string().max(200).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(adminSchema), total: z.number().int() }),
  permission: 'roles.read',
  async handle({ input, ctx }) {
    return refusing(() => listAdmins(ctx.get(RBAC), rbacActor(ctx), { q: input.q, page: input.page, pageSize: input.pageSize }));
  },
});

const assignment = z.object({
  userId: z.string().min(1).max(200),
  roleId: z.string().uuid(),
  /** True: the assignment applies in every tenant. Only a global role can have it. */
  global: z.boolean().default(false),
});

export const assignEndpoint = endpoint({
  summary: 'Give a role to a user',
  tags: ['console'],
  input: assignment,
  permission: 'roles.assign',
  audit: { action: 'roles.assign', entity: 'roles.assignment', entityId: (input) => input.userId },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await refusing(() => ctx.get(RBAC).assign(actor, input.userId, input.roleId, input.global ? undefined : actor.tenantId));
    return { userId: input.userId, roleId: input.roleId };
  },
});

export const unassignEndpoint = endpoint({
  summary: 'Take a role back from a user',
  tags: ['console'],
  input: assignment,
  permission: 'roles.assign',
  audit: { action: 'roles.unassign', entity: 'roles.assignment', entityId: (input) => input.userId },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await refusing(() => ctx.get(RBAC).unassign(actor, input.userId, input.roleId, input.global ? undefined : actor.tenantId));
    return { userId: input.userId, roleId: input.roleId };
  },
});

// The roles and permissions page: roles of the tenant with their leaves, and the leaf catalogue.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { z } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { refusing } from '../services/refusals.mts';
import { listRoles } from '../services/roles.mts';
import { roleListSchema, roleSchema } from '../services/wire.mts';

export const listRolesEndpoint = endpoint({
  summary: 'List the roles of the tenant',
  description: 'Global roles and the roles of the tenant, each with its leaves, and the catalogue of every leaf.',
  tags: ['console'],
  output: roleListSchema,
  permission: 'roles.read',
  async handle({ ctx }) {
    const rows = await refusing(() => listRoles(ctx.get(RBAC), rbacActor(ctx)));
    return { rows, catalogue: ctx.get(PERMISSIONS).all() };
  },
});

export const createRoleEndpoint = endpoint({
  summary: 'Create a role',
  tags: ['console'],
  input: z.object({
    slug: z.string().min(2).max(32),
    label: z.string().min(1).max(80),
    /** `tenant`: a role of the actor's tenant. `global`: a role for every tenant. */
    scope: z.enum(['tenant', 'global']).default('tenant'),
  }),
  output: roleSchema,
  permission: 'roles.write',
  audit: { action: 'roles.create', entity: 'roles' },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const role = await refusing(() =>
      ctx.get(RBAC).createRole(actor, { slug: input.slug, label: input.label, ...(input.scope === 'tenant' ? { tenantId: actor.tenantId } : {}) }),
    );
    return { ...role, owner: false };
  },
});

const leaves = z.object({ id: z.string().uuid(), permissions: z.array(z.string()).min(1).max(500) });

export const grantEndpoint = endpoint({
  summary: 'Add leaves to a role',
  tags: ['console'],
  input: leaves,
  permission: 'roles.write',
  audit: { action: 'roles.grant', entity: 'roles' },
  async handle({ input, ctx }) {
    await refusing(() => ctx.get(RBAC).grant(rbacActor(ctx), input.id, input.permissions));
    return { id: input.id, permissions: input.permissions };
  },
});

export const revokeEndpoint = endpoint({
  summary: 'Remove leaves from a role',
  tags: ['console'],
  input: leaves,
  permission: 'roles.write',
  audit: { action: 'roles.revoke', entity: 'roles' },
  async handle({ input, ctx }) {
    await refusing(() => ctx.get(RBAC).revoke(rbacActor(ctx), input.id, input.permissions));
    return { id: input.id, permissions: input.permissions };
  },
});

export const deleteRoleEndpoint = endpoint({
  summary: 'Delete a role',
  description: 'Refuses the owner role. A role that a user still holds needs `force`, which also takes it back from each user.',
  tags: ['console'],
  input: z.object({ id: z.guid(), force: z.boolean().default(false) }),
  permission: 'roles.write',
  async handle({ input, ctx }) {
    await refusing(() => ctx.get(RBAC).deleteRole(rbacActor(ctx), input.id, { force: input.force }));
    return { id: input.id };
  },
});

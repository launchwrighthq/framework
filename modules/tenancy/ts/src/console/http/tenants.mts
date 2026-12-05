// The tenants of the platform console (list, one tenant, create, update) and the tenant switcher
// list of the tenant console (`GET /tenants/mine`).
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import { TENANT_STATUSES, type TenantRow } from '../../schema.mts';
import { TENANT_PAGE_MAX } from '../../services/tenants.mts';
import { TENANTS } from '../../tokens.mts';

export const tenantSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  status: z.enum(TENANT_STATUSES),
  createdAt: z.string(),
});
export type TenantView = z.infer<typeof tenantSchema>;

export const tenantPageSchema = z.object({ rows: z.array(tenantSchema), total: z.number().int() });
export type TenantPageView = z.infer<typeof tenantPageSchema>;

/** One row of the tenant switcher. */
export const tenantOptionSchema = z.object({ id: z.string(), name: z.string(), slug: z.string() });
export type TenantOptionView = z.infer<typeof tenantOptionSchema>;

/** The body of `POST /tenants`. */
export const newTenantSchema = z.object({
  slug: z.string().trim().toLowerCase().min(1).max(63),
  name: z.string().trim().min(1).max(200),
});
export type NewTenantInput = z.infer<typeof newTenantSchema>;

/** The body of `POST /tenants/:id`. The slug never changes. */
export const tenantPatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  status: z.enum(TENANT_STATUSES).optional(),
});
export type TenantPatchInput = z.infer<typeof tenantPatchSchema>;

function view(t: TenantRow): TenantView {
  return { id: t.id, slug: t.slug, name: t.name, status: t.status, createdAt: t.createdAt.toISOString() };
}

export const listTenants = endpoint({
  summary: 'List the tenants',
  tags: ['console'],
  input: z.object({
    q: z.string().trim().max(200).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(TENANT_PAGE_MAX).default(25),
  }),
  output: tenantPageSchema,
  permission: 'tenancy.read',
  async handle({ input, ctx }) {
    const page = await refusing(() =>
      ctx.get(TENANTS).page(rbacActor(ctx), {
        limit: input.pageSize,
        offset: (input.page - 1) * input.pageSize,
        ...(input.q ? { q: input.q } : {}),
      }),
    );
    return { rows: page.rows.map(view), total: page.total };
  },
});

export const myTenants = endpoint({
  summary: 'List the tenants where the operator holds a role',
  tags: ['console'],
  output: z.array(tenantOptionSchema),
  permission: 'console.enter',
  async handle({ ctx }) {
    const rows = await refusing(() => ctx.get(TENANTS).mine(rbacActor(ctx)));
    return rows.map((t) => ({ id: t.id, name: t.name, slug: t.slug }));
  },
});

export const getTenant = endpoint({
  summary: 'Read one tenant',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: tenantSchema,
  permission: 'tenancy.read',
  async handle({ input, ctx }) {
    return view(await refusing(() => ctx.get(TENANTS).read(rbacActor(ctx), input.id)));
  },
});

export const createTenant = endpoint({
  summary: 'Create a tenant',
  tags: ['console'],
  input: newTenantSchema,
  output: tenantSchema,
  permission: 'tenancy.write',
  audit: { action: 'tenancy.tenants.create', entity: 'tenancy.tenants' },
  async handle({ input, ctx }) {
    return view(await refusing(() => ctx.get(TENANTS).create(rbacActor(ctx), input)));
  },
});

export const updateTenant = endpoint({
  summary: 'Rename, suspend or resume a tenant',
  tags: ['console'],
  input: tenantPatchSchema.extend({ id: z.string().uuid() }),
  output: tenantSchema,
  permission: 'tenancy.write',
  audit: { action: 'tenancy.tenants.update', entity: 'tenancy.tenants' },
  async handle({ input, ctx }) {
    const { id, name, status } = input;
    const patch = { ...(name !== undefined ? { name } : {}), ...(status !== undefined ? { status } : {}) };
    return view(await refusing(() => ctx.get(TENANTS).update(rbacActor(ctx), id, patch)));
  },
});

// GET /v1/console/audit: the audit log viewer, with keyset or offset pages, a sort and a text
// search. GET /v1/console/audit/filters: the distinct values of one field, for the filter menus.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { z } from '@launchwrighthq/kernel';
import { refusing } from '../../services/refusals.mts';

export const auditRowSchema = z.object({
  id: z.string(),
  at: z.string(),
  actorId: z.string(),
  impersonatorId: z.string().nullable(),
  via: z.string().nullable(),
  action: z.string(),
  entity: z.string().nullable(),
  entityId: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
  meta: z.record(z.string(), z.unknown()).nullable(),
});
export type AuditRowView = z.infer<typeof auditRowSchema>;

export const auditPageSchema = z.object({ rows: z.array(auditRowSchema), nextCursor: z.string().nullable() });
export type AuditPageView = z.infer<typeof auditPageSchema>;

/** The orders of `GET /audit`: a field ascending, or descending with a leading `-`. */
export const AUDIT_ORDERS = ['at', '-at', 'actor', '-actor', 'action', '-action'] as const;
export type AuditOrderView = (typeof AUDIT_ORDERS)[number];

/** The fields that `GET /audit/filters` lists. */
export const AUDIT_FILTER_FIELDS = ['actor', 'action', 'entity'] as const;
export type AuditFilterField = (typeof AUDIT_FILTER_FIELDS)[number];

export const auditFiltersSchema = z.object({ values: z.array(z.string()) });
export type AuditFiltersView = z.infer<typeof auditFiltersSchema>;

export const listAuditEndpoint = endpoint({
  summary: 'Read the audit log of the tenant',
  tags: ['console'],
  input: z.object({
    actor: z.string().max(200).optional(),
    entity: z.string().max(200).optional(),
    entityId: z.string().max(200).optional(),
    action: z.string().max(200).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    q: z.string().max(200).optional(),
    order: z.enum(AUDIT_ORDERS).default('-at'),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).max(100_000).optional(),
    cursor: z.string().max(200).optional(),
  }),
  output: auditPageSchema,
  permission: 'audit.read',
  async handle({ input, ctx }) {
    const page = await refusing(() =>
      ctx.get(AUDIT).query({
        tenantId: rbacActor(ctx).tenantId,
        limit: input.limit,
        order: input.order,
        ...(input.actor ? { actor: input.actor } : {}),
        ...(input.entity ? { entity: input.entity } : {}),
        ...(input.entityId ? { entityId: input.entityId } : {}),
        ...(input.action ? { action: input.action } : {}),
        ...(input.from ? { from: new Date(input.from) } : {}),
        ...(input.to ? { to: new Date(input.to) } : {}),
        ...(input.q ? { q: input.q } : {}),
        ...(input.offset !== undefined ? { offset: input.offset } : {}),
        ...(input.cursor ? { cursor: input.cursor } : {}),
      }),
    );
    return {
      rows: page.rows.map((r) => ({ ...r, at: r.at.toISOString(), via: r.via ?? null })),
      nextCursor: page.nextCursor,
    };
  },
});

export const auditFiltersEndpoint = endpoint({
  summary: 'List the distinct values of one audit field in the tenant',
  tags: ['console'],
  input: z.object({ field: z.enum(AUDIT_FILTER_FIELDS), q: z.string().max(200).optional() }),
  output: auditFiltersSchema,
  permission: 'audit.read',
  async handle({ input, ctx }) {
    const query = { tenantId: rbacActor(ctx).tenantId, ...(input.q ? { q: input.q } : {}) };
    return { values: await refusing(() => ctx.get(AUDIT).distinct(input.field, query)) };
  },
});

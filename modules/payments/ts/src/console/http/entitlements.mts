// The entitlements of the tenant in the console: a paged list, by user and feature.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import type { Entitlement } from '../../services/entitlements.mts';
import { ENTITLEMENTS } from '../../tokens.mts';

export const entitlementSchema = z.object({
  id: z.string(),
  subjectType: z.enum(['user', 'org']),
  subjectId: z.string(),
  feature: z.string(),
  source: z.enum(['order', 'subscription', 'manual']),
  sourceRef: z.string().nullable(),
  validFrom: z.string(),
  validUntil: z.string().nullable(),
  revokedAt: z.string().nullable(),
  /** True when the entitlement is in force now. */
  active: z.boolean(),
});
export type EntitlementView = z.infer<typeof entitlementSchema>;

export function entitlementView(e: Entitlement, now: Date): EntitlementView {
  const t = now.getTime();
  return {
    id: e.id,
    subjectType: e.subject.type,
    subjectId: e.subject.id,
    feature: e.feature,
    source: e.source,
    sourceRef: e.sourceRef,
    validFrom: e.validFrom.toISOString(),
    validUntil: e.validUntil === null ? null : e.validUntil.toISOString(),
    revokedAt: e.revokedAt === null ? null : e.revokedAt.toISOString(),
    active: e.revokedAt === null && e.validFrom.getTime() <= t && (e.validUntil === null || e.validUntil.getTime() > t),
  };
}

/** Every entitlement row of the tenant, newest first: active, ended and revoked. */
export const listEntitlements = endpoint({
  summary: 'List entitlements',
  tags: ['console'],
  input: z.object({
    userId: z.string().trim().min(1).max(200).optional(),
    feature: z.string().trim().min(1).max(100).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(entitlementSchema), total: z.number().int() }),
  permission: 'payments.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const page = await refusing(() =>
      ctx.get(ENTITLEMENTS).page(tenantId, {
        limit: input.pageSize,
        offset: (input.page - 1) * input.pageSize,
        ...(input.userId ? { subject: { type: 'user', id: input.userId } } : {}),
        ...(input.feature ? { feature: input.feature } : {}),
      }),
    );
    const now = ctx.get(CLOCK).date();
    return { rows: page.rows.map((e) => entitlementView(e, now)), total: page.total };
  },
});

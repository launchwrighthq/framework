// GET /v1/console/ratelimit/policies: the policies and their current buckets.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { HttpError } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { RATELIMIT } from '../../tokens.mts';

export const bucketSchema = z.object({ subject: z.string(), remaining: z.number(), resetAt: z.string() });
export type BucketRowView = z.infer<typeof bucketSchema>;

export const policySchema = z.object({
  name: z.string(),
  algorithm: z.enum(['fixed-window', 'sliding-window', 'token-bucket']),
  limit: z.number(),
  windowMs: z.number(),
  capacity: z.number(),
  by: z.union([z.array(z.string()), z.literal('function')]),
  onStoreError: z.enum(['allow', 'deny']),
  store: z.string(),
  /** Null when the store cannot list its buckets (the `cache` store). */
  buckets: z.array(bucketSchema).nullable(),
});
export type PolicyRowView = z.infer<typeof policySchema>;

export const policiesSchema = z.object({ policies: z.array(policySchema) });
export type PoliciesView = z.infer<typeof policiesSchema>;

/**
 * Every policy with up to `limit` current buckets. The buckets of all tenants share one store, so
 * the actor must hold `ratelimit.read` through a global assignment. A leaf from a role of one tenant
 * gives 403 `ratelimit.read.global`. A system actor passes.
 */
export const listPoliciesEndpoint = endpoint({
  summary: 'List the rate limit policies and their current buckets',
  tags: ['console'],
  input: z.object({ limit: z.number().int().min(1).max(200).default(50) }),
  output: policiesSchema,
  permission: 'ratelimit.read',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    if (actor.via !== 'system' && !(await ctx.get(RBAC).permissionsOf(actor.userId)).has('ratelimit.read')) {
      throw new HttpError(403, 'ratelimit.read.global', 'The buckets of every tenant need ratelimit.read in a global role');
    }
    const views = await ctx.get(RATELIMIT).view(input.limit);
    return {
      policies: views.map((v) => ({
        ...v,
        buckets: v.buckets === null ? null : v.buckets.map((b) => ({ subject: b.subject, remaining: b.remaining, resetAt: new Date(b.resetAt).toISOString() })),
      })),
    };
  },
});

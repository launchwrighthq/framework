// `PUT /v1/console/partners/:slug/api-access`: the operator sets the API switch of a partner and its
// hourly limits per cost class. A limit of null goes back to the default.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { z } from '@launchwrighthq/kernel';
import { API_LIMIT_MAX, limitsOf } from '../../services/api-access.mts';
import { PARTNERS } from '../../tokens.mts';
import { PARTNER_API_ACCESS } from '../tokens.mts';

const limit = z.number().int().min(1).max(API_LIMIT_MAX).nullable().optional();

export const putApiAccess = endpoint({
  summary: 'Set the API switch of a partner and its hourly limits per cost class',
  input: z.object({ slug: z.string().min(1), enabled: z.boolean().optional(), lightPerHour: limit, heavyPerHour: limit, writePerHour: limit }),
  output: z.object({ enabled: z.boolean(), limits: z.object({ light: z.number().int(), heavy: z.number().int(), write: z.number().int() }) }),
  permission: 'partners.write',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const { slug, ...patch } = input;
    const partner = await ctx.get(PARTNERS).require(actor.tenantId, slug);
    const after = await ctx.get(PARTNER_API_ACCESS).set(partner, patch, actor);
    return { enabled: after.apiEnabled, limits: limitsOf(after) };
  },
});

// The figures of every partner in a range for the operator: `GET /v1/console/partners-totals`. The
// admin MCP tool `partners_totals` of `../../api` answers the same body.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { rangeField, rangeWindow } from '../../services/facts-range.mts';
import { partnerTotals } from '../services/totals.mts';
import { moneySchema } from './summary.mts';

const figures = {
  claims: z.number().int(),
  confirmed: z.number().int(),
  earned: moneySchema,
  /** The sum of every ledger line now: available and pending, less what is paid out. */
  owed: moneySchema,
  /** The payouts marked paid in the range. */
  paid: moneySchema,
};

export const totalsSchema = z.object({
  ...figures,
  partners: z.array(z.object({ slug: z.string(), name: z.string(), status: z.string(), ...figures })),
});
export type PartnerTotalsView = z.infer<typeof totalsSchema>;

export const totalsInput = z.object({ range: rangeField });

/** The handler body of the route and of the tool. */
export const totalsHandle = async ({ input, ctx }: { input: z.infer<typeof totalsInput>; ctx: Parameters<typeof rbacActor>[0] }): Promise<PartnerTotalsView> =>
  partnerTotals(ctx.get(DB), rbacActor(ctx).tenantId, rangeWindow(input.range, ctx.get(CLOCK).date()));

export const partnersTotals = endpoint({
  summary: 'The figures of every partner in a range: claims, confirmed, earned, owed and paid',
  tags: ['console'],
  input: totalsInput,
  output: totalsSchema,
  permission: 'partners.read',
  handle: totalsHandle,
});

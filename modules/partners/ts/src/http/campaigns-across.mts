// The campaigns of every partner for the operator and the admin MCP: per partner, its campaigns
// summed in a range and to date with the operator figures, and the program summed over the partners.
// Archived campaigns count only when asked.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DB } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { campaigns, partners } from '../schema.mts';
import { type CampaignFigures, figuresOf, NO_LEADS, plus } from '../services/campaign-figures.mts';
import { totalsOf } from '../services/campaign-figures-views.mts';
import { rangeField } from '../services/facts-range.mts';
import { campaignRows, viewsOf } from './campaigns.mts';
import { figuresSchema } from './campaigns-schema.mts';

const partnerTotals = z.object({ slug: z.string(), name: z.string(), campaigns: z.number().int(), range: figuresSchema, figures: figuresSchema });

export const campaignsAcrossSchema = z.object({
  partners: z.array(partnerTotals),
  /** Every partner summed: in the range, and to date. */
  range: figuresSchema,
  figures: figuresSchema,
});

/** The sums of the partner rows, from their counts and spend. */
function programOf(rows: ReadonlyArray<Record<'range' | 'figures', CampaignFigures>>, pick: 'range' | 'figures') {
  let c = NO_LEADS;
  let spend = 0;
  for (const r of rows) {
    const f = r[pick];
    c = plus(c, { leads: f.leads, paying: f.paying, earnedMinor: f.returnMinor, netMinor: f.our.netMinor });
    spend += f.spendMinor;
  }
  return figuresOf(c, spend);
}

export const campaignsAcross = endpoint({
  summary: 'The campaigns of every partner: per partner and for the program, in a range and to date, in USD',
  tags: ['console'],
  input: z.object({ range: rangeField, archived: z.boolean().default(false) }),
  output: campaignsAcrossSchema,
  permission: 'campaigns.read',
  mcp: { name: 'partners_campaigns' },
  async handle({ input, ctx }) {
    const tenantId = rbacActor(ctx).tenantId;
    const db = ctx.get(DB);
    const owners = await db
      .select()
      .from(partners)
      .where(and(eq(partners.tenantId, tenantId), ne(partners.status, 'removed'), inArray(partners.id, db.select({ id: campaigns.partnerId }).from(campaigns))))
      .orderBy(asc(partners.slug));
    const rows = [];
    for (const partner of owners) {
      const { views } = await viewsOf(ctx, partner, await campaignRows(ctx, partner.id, { archived: input.archived }), input.range);
      rows.push({ slug: partner.slug, name: partner.name, campaigns: views.length, range: totalsOf(views, (v) => v.range), figures: totalsOf(views, (v) => v.figures) });
    }
    return { partners: rows, range: programOf(rows, 'range'), figures: programOf(rows, 'figures') };
  },
});

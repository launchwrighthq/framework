// The campaign parts of `GET /overview`. `campaigns`: the live campaigns summed in the range of the
// widget against the period before. `campaign`: one picked campaign over its own days, with its
// spend and earned and its leads per day. A member needs `campaigns.read` and the campaigns switch
// of the partner, an operator the operator leaf `campaigns.read`; without it a part is null.
import { rbacActor } from '@launchwrighthq/api';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import type { PartnerScope } from '../partner/services/kind.mts';
import type { PartnerRow } from '../schema.mts';
import { CAMPAIGNS_FEATURE } from '../services/access.mts';
import { type CampaignView, pageOf, totalsOf } from '../services/campaign-figures-views.mts';
import { utcDay } from '../services/campaign-spend.mts';
import type { Range } from '../services/facts-range.mts';
import { settlements } from '../services/figure-marks.mts';
import { campaignRows, campaignsOf, viewsOf } from './campaigns.mts';
import { campaignFor, campaignSchema, figuresFor, figuresSchema } from './campaigns-schema.mts';

export const CAMPAIGN_SECTIONS = ['campaigns', 'campaign'] as const;
export type CampaignSection = (typeof CAMPAIGN_SECTIONS)[number];

const minor = z.number().int();

/** The fields that the campaign parts add to the answer of `GET /overview`. */
export const campaignWidgetFields = {
  campaigns: z.object({ live: minor, range: figuresSchema, prior: figuresSchema.nullable() }).nullable().optional(),
  campaign: z
    .object({
      campaign: campaignSchema,
      cumulative: z.array(z.object({ day: z.string(), spendMinor: minor, earnedMinor: settlements(minor) })),
      paybackDay: settlements(z.string().nullable()),
      leadDays: z.array(z.object({ day: z.string(), leads: minor, cplMinor: minor.nullable() })),
    })
    .nullable()
    .optional(),
};

export type CampaignParts = { campaigns?: z.infer<typeof campaignWidgetFields.campaigns>; campaign?: z.infer<typeof campaignWidgetFields.campaign> };

export const isCampaignSection = (s: string): s is CampaignSection => (CAMPAIGN_SECTIONS as readonly string[]).includes(s);

export interface CampaignWidgetQuery {
  section: CampaignSection;
  range: Range;
  /** The picked campaign of the Campaign widget. */
  campaign?: string | undefined;
  /** The links of the bot or link filter: only the campaigns that hold one of them count. Null: every campaign. */
  linkIds: readonly string[] | null;
}

const holds = (v: CampaignView, linkIds: readonly string[] | null): boolean => linkIds === null || v.links.some((l) => linkIds.includes(l.id));

async function liveCampaigns(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, q: CampaignWidgetQuery) {
  const rows = (await campaignRows(ctx, partner.id, { archived: false })).filter((c) => c.endsOn === null || c.endsOn >= utcDay(ctx.get(CLOCK).date()));
  const views = (await viewsOf(ctx, partner, rows, q.range)).views.filter((v) => holds(v, q.linkIds));
  const reader = { operator: scope.operatorView };
  return { live: views.length, range: figuresFor(totalsOf(views, (v) => v.range), reader), prior: q.range === 'all' ? null : figuresFor(totalsOf(views, (v) => v.prior), reader) };
}

async function oneCampaign(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, id: string) {
  const row = await campaignsOf(ctx).get(partner, id);
  const { data, money, views } = await viewsOf(ctx, partner, [row], 'all');
  const parts = pageOf(data[0] as (typeof data)[number], money, utcDay(ctx.get(CLOCK).date()));
  return {
    campaign: campaignFor(views[0] as CampaignView, { operator: scope.operatorView }),
    cumulative: parts.cumulative,
    paybackDay: parts.paybackDay,
    leadDays: parts.leadDays.map((d) => ({ day: d.day, leads: d.leads, cplMinor: d.cplMinor })),
  };
}

/** The operator view holds every partner leaf, so it reads the operator leaf of the actor instead. */
async function seesCampaigns(ctx: RequestContext, scope: PartnerScope): Promise<boolean> {
  if (!scope.operatorView) return scope.permissions.has('campaigns.read') && scope.org.features.includes(CAMPAIGNS_FEATURE);
  const actor = rbacActor(ctx);
  return (await ctx.get(RBAC).permissionsOf(actor.userId, actor.tenantId)).has('campaigns.read');
}

/** One campaign part of the Overview. The Campaign widget without a picked campaign gives null. */
export async function campaignPart(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, q: CampaignWidgetQuery): Promise<CampaignParts> {
  const allowed = await seesCampaigns(ctx, scope);
  if (q.section === 'campaigns') return { campaigns: allowed ? await liveCampaigns(ctx, scope, partner, q) : null };
  return { campaign: allowed && q.campaign !== undefined ? await oneCampaign(ctx, scope, partner, q.campaign) : null };
}

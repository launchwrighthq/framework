// The twin routes of the Campaigns page: the list with its totals, the dialog writes, archive, the
// spend preview of the dialog and of the spend import, and the Save of the import. One handler
// serves the member at `/v1/partner-console/campaigns` and the operator at
// `/v1/console/partners/:slug/campaigns`; only the operator gets the `our` figures.
import { twinEndpoints } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { granterOf, type PartnerOrg, partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import { campaigns, type PartnerRow } from '../schema.mts';
import { previewLeads } from '../services/campaign-attribution.mts';
import { type CampaignView, dayWindowOf, readCampaigns, totalsOf } from '../services/campaign-figures-views.mts';
import { CAMPAIGN_RATES, type SpendEntry, utcDay } from '../services/campaign-spend.mts';
import type { CampaignService } from '../services/campaigns.mts';
import type { CampaignDraft } from '../services/campaigns-rules.mts';
import { rangeField } from '../services/facts-range.mts';
import { PARTNER_TAGS } from '../services/integrations-tokens.mts';
import { PARTNER_CAMPAIGNS } from '../tokens.mts';
import { campaignFor, campaignListSchema, campaignSchema, draftFields, figuresFor, minorOf, previewSchema, spendEntrySchema } from './campaigns-schema.mts';

const twin = twinEndpoints<PartnerOrg>();

/** The campaign service of the app. */
export const campaignsOf = (ctx: RequestContext): CampaignService => ctx.get(PARTNER_CAMPAIGNS);

export const ratesOf = (ctx: RequestContext) => (ctx.container.has(CAMPAIGN_RATES) ? ctx.get(CAMPAIGN_RATES) : undefined);

/** The views of `rows` of the partner in a range. */
export async function viewsOf(ctx: RequestContext, partner: PartnerRow, rows: Parameters<typeof readCampaigns>[2], range: z.output<typeof rangeField>) {
  const now = ctx.get(CLOCK).date();
  return readCampaigns(ctx.get(DB), partner, rows, {
    window: dayWindowOf(range, now),
    today: utcDay(now),
    rates: ratesOf(ctx),
    tagsOf: (ids) => ctx.get(PARTNER_TAGS).ofRows('campaigns', ids),
  });
}

/** The campaigns of a partner, newest first; archived ones only when asked. */
export function campaignRows(ctx: RequestContext, partnerId: string, opts: { archived: boolean }) {
  return ctx
    .get(DB)
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.partnerId, partnerId), opts.archived ? undefined : isNull(campaigns.archivedAt)))
    .orderBy(desc(campaigns.startsOn), desc(campaigns.createdAt));
}

type DraftInput = Pick<CampaignDraft, 'name' | 'linkIds' | 'startsOn' | 'endsOn' | 'currency' | 'split'> & {
  amountMinor?: number | string | undefined;
  days?: Array<{ day: string; amountMinor: number | string }> | undefined;
};

const draftOf = (input: DraftInput): CampaignDraft => ({
  name: input.name,
  linkIds: input.linkIds,
  startsOn: input.startsOn,
  endsOn: input.endsOn,
  currency: input.currency,
  split: input.split,
  amountMinor: input.amountMinor === undefined ? undefined : minorOf(input.amountMinor),
  days: input.days?.map((d) => ({ day: d.day, amountMinor: minorOf(d.amountMinor) })),
});

/** The view of one written campaign. */
async function written(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, id: string) {
  const row = await campaignsOf(ctx).get(partner, id);
  const { views } = await viewsOf(ctx, partner, [row], 'all');
  return campaignFor(views[0] as CampaignView, { operator: scope.operatorView });
}

export const listCampaigns = twin({
  id: 'campaigns.list',
  summary: 'List the campaigns with their figures to date and in a range, and the totals of the list',
  input: z.object({
    range: rangeField,
    q: z.string().trim().max(100).optional(),
    tag: z.string().trim().min(1).max(64).optional(),
    archived: z.boolean().default(false),
  }),
  output: campaignListSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const text = input.q?.toLowerCase() ?? '';
    const tagged = input.tag === undefined ? null : new Set(await ctx.get(PARTNER_TAGS).rowsNamed(partner.id, 'campaigns', input.tag));
    const rows = (await campaignRows(ctx, partner.id, { archived: input.archived })).filter((c) => (text === '' || c.name.toLowerCase().includes(text)) && (tagged === null || tagged.has(c.id)));
    const { views } = await viewsOf(ctx, partner, rows, input.range);
    const reader = { operator: scope.operatorView };
    const prior = input.range === 'all' ? null : figuresFor(totalsOf(views, (v) => v.prior), reader);
    return { rows: views.map((v) => campaignFor(v, reader)), totals: { range: figuresFor(totalsOf(views, (v) => v.range), reader), prior } };
  },
});

export const createCampaign = twin({
  id: 'campaigns.create',
  method: 'POST',
  summary: 'Make a campaign: links, days and spend, converted to USD at the rate of each day',
  input: z.object(draftFields),
  output: campaignSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const made = await campaignsOf(ctx).create(partner, draftOf(input), granterOf(scope).actor, input.tags);
    return written(ctx, scope, partner, made.id);
  },
});

export const updateCampaign = twin({
  id: 'campaigns.update',
  method: 'PATCH',
  summary: 'Replace the name, links, days and spend of a live campaign',
  input: z.object({ id: z.uuid(), ...draftFields }),
  output: campaignSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    await campaignsOf(ctx).update(partner, input.id, draftOf(input), granterOf(scope).actor, input.tags);
    return written(ctx, scope, partner, input.id);
  },
});

export const archiveCampaign = twin({
  id: 'campaigns.archive',
  method: 'POST',
  summary: 'Archive a campaign for good; it keeps its figures and its leads',
  input: z.object({ id: z.uuid() }),
  output: campaignSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    await campaignsOf(ctx).archive(partner, input.id, granterOf(scope).actor);
    return written(ctx, scope, partner, input.id);
  },
});

const entriesOf = (days: ReadonlyArray<z.output<typeof spendEntrySchema>>, currency: string): SpendEntry[] =>
  days.map((d) => ({ day: d.day, amountMinor: minorOf(d.amountMinor), currency: d.currency ?? currency, impressions: d.impressions ?? null, clicks: d.clicks ?? null }));

export const previewSpend = twin({
  id: 'campaigns.preview',
  method: 'POST',
  summary: 'Convert spend to USD at the rate of each day without a write: the dialog figure or the days of a spend import',
  description: 'Give `campaign` for the days of a stored campaign, or `startsOn` and `endsOn` for a draft. With `linkIds`, the answer also counts the leads of those links on the days and before the start.',
  input: z.object({
    campaign: z.uuid().optional(),
    startsOn: z.iso.date().optional(),
    endsOn: z.iso.date().nullable().optional(),
    linkIds: z.array(z.uuid()).max(50).optional(),
    currency: draftFields.currency,
    split: draftFields.split,
    amountMinor: draftFields.amountMinor,
    days: z.array(spendEntrySchema).max(400).optional(),
  }),
  output: previewSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const service = campaignsOf(ctx);
    const stored = input.campaign === undefined ? null : await service.get(partner, input.campaign);
    const span = { startsOn: stored?.startsOn ?? input.startsOn ?? '', endsOn: stored === null ? (input.endsOn ?? null) : stored.endsOn };
    const entries =
      input.days !== undefined
        ? entriesOf(input.days, input.currency)
        : service.entriesOf({ ...span, name: 'preview', linkIds: [], currency: input.currency, split: input.split, amountMinor: minorOf(input.amountMinor ?? 0) });
    const days = await service.preview(entries, span);
    const today = utcDay(ctx.get(CLOCK).date());
    const leads = input.linkIds === undefined ? null : await previewLeads(ctx.get(DB), partner.id, input.linkIds, span.startsOn, span.endsOn ?? today);
    return {
      days: days.map((d) => ({ ...d, amountMinor: String(d.amountMinor) })),
      usdTotalMinor: days.reduce((n, d) => n + (d.usdMinor ?? 0), 0),
      noRate: days.filter((d) => d.usdMinor === null).map((d) => d.day),
      leads,
    };
  },
});

export const saveSpend = twin({
  id: 'campaigns.spend',
  method: 'PUT',
  summary: 'Save the days of a spend import: the campaign becomes per day with exactly these days',
  description: 'Every day converts at its own rate. A future day, or a day with no rate on it or before it, refuses the whole save.',
  input: z.object({ id: z.uuid(), currency: draftFields.currency, days: z.array(spendEntrySchema).min(1).max(400) }),
  output: campaignSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    await campaignsOf(ctx).saveSpend(partner, input.id, entriesOf(input.days, input.currency), granterOf(scope).actor);
    return written(ctx, scope, partner, input.id);
  },
});

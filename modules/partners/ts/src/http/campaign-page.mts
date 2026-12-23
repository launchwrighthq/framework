// The twin route of one campaign page: the view with its range, spend and earned with the payback
// day, LTV by lead age, leads and cost per lead per lead day, the network figures, the figures by
// link, and the funnels over the links and the days of the campaign with the spend per step.
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import type { PartnerRow } from '../schema.mts';
import { ratio } from '../services/campaign-figures.mts';
import { type CampaignView, pageOf } from '../services/campaign-figures-views.mts';
import { addDays, dayStart, utcDay } from '../services/campaign-spend.mts';
import { rangeField } from '../services/facts-range.mts';
import { figureTwin, hiddenKinds, payments, settlements, visibleSteps } from '../services/figure-marks.mts';
import { FUNNELS, PARTNER_FUNNELS } from '../services/registries-tokens.mts';
import { campaignsOf, viewsOf } from './campaigns.mts';
import { campaignFor, campaignSchema } from './campaigns-schema.mts';

const twin = figureTwin;
const minor = z.number().int();
const orNull = minor.nullable();

export const campaignPageSchema = z.object({
  campaign: campaignSchema,
  cumulative: z.array(z.object({ day: z.string(), spendMinor: minor, earnedMinor: settlements(minor) })),
  paybackDay: settlements(z.string().nullable()),
  ltvByAge: settlements(z.array(z.object({ age: minor, leads: minor, ltvMinor: settlements(orNull) }))),
  leadDays: z.array(
    z.object({ day: z.string(), spendMinor: minor, leads: minor, paying: payments(minor), cplMinor: orNull, cacMinor: payments(orNull), earnedMinor: settlements(minor), ltvMinor: settlements(orNull), ourNetMinor: payments(minor) }),
  ),
  byLink: z.array(z.object({ id: z.string(), code: minor, name: z.string(), leads: minor, paying: payments(minor), earnedMinor: settlements(minor), ltvMinor: settlements(orNull), ourNetMinor: payments(minor) })),
  network: z.object({ impressions: minor, clicks: minor, ctrBp: orNull, cpcMinor: orNull, cpmMinor: orNull, clickToLeadBp: orNull }).nullable(),
  funnels: z.array(z.object({ name: z.string(), label: z.string(), steps: z.array(z.object({ key: z.string(), label: z.string(), people: minor, spendPerPersonMinor: orNull })) })),
});
export type CampaignPageView = z.infer<typeof campaignPageSchema>;

/** The funnels over the links of the campaign on its days: the people of each link summed, and the spend to date per person. */
async function funnelsOf(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, view: CampaignView, today: string): Promise<CampaignPageView['funnels']> {
  const reader = ctx.get(PARTNER_FUNNELS);
  const end = view.endsOn !== null && view.endsOn < today ? view.endsOn : today;
  const window = { from: dayStart(view.startsOn), to: dayStart(addDays(end, 1)) };
  const goals = scope.permissions.has('goals.read');
  const hidden = await hiddenKinds(ctx, scope);
  const spend = view.figures.spendMinor;
  return Promise.all(
    ctx
      .get(FUNNELS)
      .list()
      .map(async (f) => {
        const perLink = await Promise.all(view.links.map((l) => reader.read(partner.id, { funnel: f.name, window, goals, linkId: l.id })));
        const first = perLink[0];
        const steps = (first?.steps ?? []).map((s, i) => {
          const people = perLink.reduce((n, v) => n + (v.steps[i]?.people ?? 0), 0);
          return { key: s.key, label: s.label, people, spendPerPersonMinor: ratio(spend, people) };
        });
        return { name: f.name, label: f.label, steps: visibleSteps(ctx, hidden, f.name, steps) };
      }),
  );
}

export const getCampaign = twin({
  id: 'campaigns.get',
  summary: 'One campaign page: its figures in a range, spend and earned, payback day, LTV by lead age, lead days, links, network and funnels',
  input: z.object({ id: z.uuid(), range: rangeField }),
  output: campaignPageSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const row = await campaignsOf(ctx).get(partner, input.id);
    const { data, money, views } = await viewsOf(ctx, partner, [row], input.range);
    const view = views[0] as CampaignView;
    const today = utcDay(ctx.get(CLOCK).date());
    const parts = pageOf(data[0] as (typeof data)[number], money, today);
    const reader = { operator: scope.operatorView };
    const hideOur = <T extends { ourNetMinor: number }>(r: T): Omit<T, 'ourNetMinor'> | T => {
      const { ourNetMinor, ...rest } = r;
      return reader.operator ? { ...rest, ourNetMinor } : rest;
    };
    return {
      ...parts,
      campaign: campaignFor(view, reader),
      leadDays: parts.leadDays.map(hideOur),
      byLink: parts.byLink.map(hideOur),
      funnels: await funnelsOf(ctx, scope, partner, view, today),
    };
  },
});

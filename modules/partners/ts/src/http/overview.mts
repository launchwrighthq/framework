// The twin routes of the Overview dashboard: `GET /overview?range&bot&link&campaign&section` answers one
// part, so a slow part fails alone, and `GET /overview/bots` gives the bots of the partner for the
// bot filter. A bot filter narrows every part to all the links of one bot.
import type { TwinBuilder } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import { links, partnerBots, type PartnerRow } from '../schema.mts';
import { PARTNER_BOT_LINKS } from '../services/bots-setup.mts';
import { LIVE } from '../services/bots-rules.mts';
import { partnerError } from '../services/errors.mts';
import { rangeField, rangeWindow, type Window } from '../services/facts-range.mts';
import { figureTwin, hiddenKinds, payments, seesPayments, settlements, visibleSteps } from '../services/figure-marks.mts';
import { FUNNELS, PARTNER_FUNNELS } from '../services/registries-tokens.mts';
import { CAMPAIGN_SECTIONS, campaignPart, campaignWidgetFields, isCampaignSection } from './campaign-widgets.mts';
import { activeOf, byLinkOf, dailyOf, geoOf, type PartQuery, paymentsOf, priorWindow, tilesOf } from './overview-parts.mts';

const twin = figureTwin;

/** The parts of the Overview. Each widget reads one. */
export const OVERVIEW_SECTIONS = ['tiles', 'active', 'daily', 'funnels', 'geo', 'payments', 'links', ...CAMPAIGN_SECTIONS] as const;
export type OverviewSection = (typeof OVERVIEW_SECTIONS)[number];

const tilesSchema = z.object({ opens: z.number(), newUsers: z.number(), goalMet: z.number(), payingUsers: payments(z.number()), payments: payments(z.number()), revenueMinor: payments(z.number()) });
const funnelSchema = z.object({ name: z.string(), label: z.string(), steps: z.array(z.object({ key: z.string(), label: z.string(), people: z.number() })) });

export const overviewSchema = z.object({
  section: z.enum(OVERVIEW_SECTIONS),
  currency: z.string(),
  tiles: tilesSchema.optional(),
  /** The tiles of the period of the same length before the range. Absent for `all`. */
  prior: tilesSchema.optional(),
  active: z.array(z.object({ day: z.string(), active: z.number(), new: z.number(), returning: z.number() })).optional(),
  daily: z.array(z.object({ day: z.string(), registered: z.number(), goalMet: z.number(), paidFirst: payments(z.number()) })).optional(),
  funnels: z.array(funnelSchema).optional(),
  geo: z.array(z.object({ country: z.string().nullable(), users: z.number(), revenueMinor: payments(z.number()) })).optional(),
  /** Absent while the viewer may not see payments: no `payments.read`, or the payments switch of the partner is off. */
  payments: payments(
    z.object({
      days: z.array(z.object({ day: z.string(), payments: payments(z.number()), revenueMinor: payments(z.number()), earnedMinor: settlements(z.number()) })),
      model: settlements(z.string()),
      shareBp: settlements(z.number()),
    }),
  ),
  links: z.array(z.object({ id: z.string(), code: z.number(), name: z.string(), opens: z.number(), newUsers: z.number(), paying: payments(z.number()), revenueMinor: payments(z.number()) })).optional(),
  ...campaignWidgetFields,
});
export type OverviewView = z.infer<typeof overviewSchema>;

/**
 * The links that narrow the parts: the picked link, else every link of the picked bot, else null.
 * A link or a bot of another partner gives 404.
 */
async function narrowing(ctx: RequestContext, partner: PartnerRow, input: { link?: string | undefined; bot?: string | undefined }): Promise<string[] | null> {
  const db = ctx.get(DB);
  if (input.link !== undefined) {
    const [row] = await db
      .select({ id: links.id })
      .from(links)
      .where(and(eq(links.partnerId, partner.id), eq(links.id, input.link)));
    if (row === undefined) throw partnerError(404, 'partners.link.unknown', `No link ${input.link}.`, { id: input.link });
    return [row.id];
  }
  if (input.bot === undefined) return null;
  const [bot] = await db
    .select({ id: partnerBots.id })
    .from(partnerBots)
    .where(and(eq(partnerBots.partnerId, partner.id), eq(partnerBots.id, input.bot)));
  if (bot === undefined) throw partnerError(404, 'partners.bot.unknown', `No bot ${input.bot}.`, { bot: input.bot });
  return ctx.get(PARTNER_BOT_LINKS).linkIdsOf(partner.id, bot.id);
}

type Reader = (ctx: { db: Db; q: PartQuery; scope: PartnerScope; now: Date; funnels: () => Promise<OverviewView['funnels']> }) => Promise<Partial<OverviewView>>;

const READERS: Record<Exclude<OverviewSection, (typeof CAMPAIGN_SECTIONS)[number]>, Reader> = {
  async tiles({ db, q, now }) {
    const prior = priorWindow(q.window, now);
    const [tiles, before] = await Promise.all([tilesOf(db, q), prior === null ? Promise.resolve(undefined) : tilesOf(db, { ...q, window: prior })]);
    return before === undefined ? { tiles } : { tiles, prior: before };
  },
  active: async ({ db, q }) => ({ active: await activeOf(db, q) }),
  daily: async ({ db, q }) => ({ daily: await dailyOf(db, q) }),
  funnels: async ({ funnels }) => ({ funnels: await funnels() }),
  geo: async ({ db, q, scope }) => ({ geo: await geoOf(db, q, { payments: seesPayments(scope) }) }),
  async payments({ db, q, scope }) {
    if (!seesPayments(scope)) return {};
    return { payments: { days: await paymentsOf(db, q), model: q.partner.payoutModel, shareBp: q.partner.shareBp } };
  },
  links: async ({ db, q, scope }) => ({ links: await byLinkOf(db, q, { payments: seesPayments(scope) }) }),
};

export const getOverview = twin({
  id: 'overview.get',
  summary: 'One part of the Overview dashboard in a range, narrowed to a bot or a link',
  input: z.object({ range: rangeField, section: z.enum(OVERVIEW_SECTIONS), bot: z.uuid().optional(), link: z.uuid().optional(), campaign: z.uuid().optional() }),
  output: overviewSchema,
  async handle({ ctx, scope, input }) {
    const db = ctx.get(DB);
    const now = ctx.get(CLOCK).date();
    const partner = await partnerRow(ctx, scope);
    const window: Window = rangeWindow(input.range, now);
    const q: PartQuery = { partner, window, linkIds: await narrowing(ctx, partner, input), hidden: await hiddenKinds(ctx, scope) };
    const funnels = async (): Promise<OverviewView['funnels']> => {
      const reader = ctx.get(PARTNER_FUNNELS);
      const goals = scope.permissions.has('goals.read');
      const names = ctx.get(FUNNELS).list().map((f) => f.name);
      return Promise.all(
        names.map(async (funnel) => {
          const view = await reader.read(partner.id, { funnel, window, goals, ...(q.linkIds !== null ? { linkIds: q.linkIds } : {}) });
          return { ...view, steps: visibleSteps(ctx, q.hidden, funnel, view.steps) };
        }),
      );
    };
    const section = input.section;
    const part = isCampaignSection(section)
      ? await campaignPart(ctx, scope, partner, { section, range: input.range, campaign: input.campaign, linkIds: q.linkIds })
      : await READERS[section]({ db, q, scope, now, funnels });
    return { section: input.section, currency: partner.currency, ...part };
  },
});

export const overviewBots = twin({
  id: 'overview.bots',
  summary: 'The bots of the partner for the bot filter of the Overview',
  output: z.object({ rows: z.array(z.object({ id: z.string(), name: z.string(), username: z.string().nullable() })) }),
  async handle({ ctx, scope }) {
    const rows = await ctx
      .get(DB)
      .select({ id: partnerBots.id, name: partnerBots.name, username: partnerBots.username })
      .from(partnerBots)
      .where(and(eq(partnerBots.partnerId, scope.org.id), inArray(partnerBots.state, [...LIVE])))
      .orderBy(asc(partnerBots.name), asc(partnerBots.id));
    return { rows };
  },
});

/** Mounts the Overview routes: each needs `overview.read`, the operator `partners.read`. */
export function mountOverviewTwins(t: TwinBuilder): void {
  const read = { leaf: 'overview.read', operator: 'partners.read' };
  t.mountTwin('/overview', getOverview, read);
  t.mountTwin('/overview/bots', overviewBots, read);
}

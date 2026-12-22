// The twin route of the link page: `GET /links/:id/page?range` gives the link with its figures, the
// counters of the page head, the link strip and the bot of a bot link. The cards below the strip
// read `GET /overview` with `link`, each over its own range; the bot card reads `GET /bots/:id`.
import type { TwinBuilder } from '@launchwrighthq/console';
import { asTenant, DB, type Db } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, eq, gte, inArray, lt, notInArray, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import { facts, type LinkRow, ledger, type PartnerRow } from '../schema.mts';
import { rangeField, rangeWindow, type Window } from '../services/facts-range.mts';
import { figureTwin, hiddenKinds, seesFigure, settlements } from '../services/figure-marks.mts';
import { PARTNER_TAGS } from '../services/integrations-tokens.mts';
import type { ContentTarget } from '../services/registries.mts';
import { PARTNER_BOT_LINKS } from '../services/bots-setup.mts';
import { EARNING_KINDS } from '../services/ledger-read.mts';
import { linkCounts } from '../services/links-counts.mts';
import { CONTENT_TARGETS, PARTNER_LINKS, PARTNER_OFFERS } from '../services/registries-tokens.mts';
import { domainsOf, facesOf, linkSchema, linkView, shareOptionsOf } from './links.mts';

const twin = figureTwin;

/** The facts that show a user came and did nothing more yet. Any other fact is engagement. */
const ARRIVAL_KINDS = ['link.clicked', 'bot.started', 'user.registered', 'user.returning'] as const;

export const linkPageSchema = z.object({
  link: linkSchema,
  currency: z.string(),
  counters: z.object({
    newUsers: z.number().int(),
    returningUsers: z.number().int(),
    /** Absent while the viewer has no `settlements.read`. */
    earnedMinor: settlements(z.number().int()),
  }),
  strip: z.object({
    landsOn: z.object({ label: z.string(), title: z.string().nullable(), position: z.number().nullable(), telegram: z.boolean() }),
    /** The users who registered through the link in the range. */
    registered: z.number().int(),
    /** Of them, the users with another fact on their sign-up day (UTC). */
    day0: z.number().int(),
    /** Of them, the users with a fact on the day after their sign-up day. */
    nextDay: z.number().int(),
    /** Of them, the users who came back on a second active day. */
    returned: z.number().int(),
  }),
  /** The bot that a bot link opens, for the bot card. Null for another link, or a bot link without its bot. */
  botId: z.string().nullable(),
});
export type LinkPageView = z.infer<typeof linkPageSchema>;

function inWindow(column: PgColumn, w: Window): SQL | undefined {
  return and(w.from === null ? undefined : gte(column, w.from), w.to === null ? undefined : lt(column, w.to));
}

const DAY_MS = 86_400_000;

/** A UTC day as `YYYY-MM-DD`. */
const utcDay = (column: PgColumn): SQL<string> => sql<string>`to_char(date_trunc('day', ${column} at time zone 'UTC'), 'YYYY-MM-DD')`;

const nextDayOf = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/**
 * The strip counts over the users who registered through the link in the window. The second read
 * gives one row per user, day and fact class, so its size grows with active days, not with facts.
 */
async function stripOf(db: Db, partner: PartnerRow, link: LinkRow, w: Window): Promise<Omit<LinkPageView['strip'], 'landsOn'>> {
  const registered = and(eq(facts.partnerId, partner.id), eq(facts.linkId, link.id), eq(facts.kind, 'user.registered'), inWindow(facts.createdAt, w));
  const joined = await db.select({ userId: facts.userId, day: utcDay(facts.createdAt) }).from(facts).where(registered);
  if (joined.length === 0) return { registered: 0, day0: 0, nextDay: 0, returned: 0 };
  const active = await db
    .selectDistinct({
      userId: facts.userId,
      day: utcDay(facts.createdAt),
      engaged: sql<boolean>`${notInArray(facts.kind, [...ARRIVAL_KINDS])}`,
      returning: sql<boolean>`${eq(facts.kind, 'user.returning')}`,
    })
    .from(facts)
    .where(and(eq(facts.partnerId, partner.id), inArray(facts.userId, db.select({ userId: facts.userId }).from(facts).where(registered))));
  const byUser = new Map<string, typeof active>();
  for (const row of active) byUser.set(row.userId ?? '', [...(byUser.get(row.userId ?? '') ?? []), row]);
  let day0 = 0;
  let nextDay = 0;
  let returned = 0;
  for (const j of joined) {
    const rows = byUser.get(j.userId ?? '') ?? [];
    if (rows.some((r) => r.engaged && r.day === j.day)) day0 += 1;
    if (rows.some((r) => r.day === nextDayOf(j.day))) nextDay += 1;
    if (rows.some((r) => r.returning)) returned += 1;
  }
  return { registered: joined.length, day0, nextDay, returned };
}

async function returningOf(db: Db, partner: PartnerRow, link: LinkRow, w: Window): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${facts.userId})::int` })
    .from(facts)
    .where(and(eq(facts.partnerId, partner.id), eq(facts.linkId, link.id), eq(facts.kind, 'user.returning'), inWindow(facts.createdAt, w)));
  return row?.n ?? 0;
}

/** What the partner earned in the window on the users who registered through the link. */
async function earnedOf(db: Db, partner: PartnerRow, link: LinkRow, w: Window): Promise<number> {
  const users = sql`(select ${facts.userId} from ${facts} where ${facts.partnerId} = ${partner.id} and ${facts.linkId} = ${link.id} and ${facts.kind} = 'user.registered')`;
  const [row] = await db
    .select({ n: sql<string>`coalesce(sum(${ledger.amountMinor}), 0)` })
    .from(ledger)
    .where(and(eq(ledger.partnerId, partner.id), eq(ledger.currency, partner.currency), inArray(ledger.kind, [...EARNING_KINDS]), inWindow(ledger.earnedAt, w), sql`${ledger.userId} in ${users}`));
  return Number(row?.n ?? 0);
}

/** The id of the bot that a bot link opens, or null. */
async function botOf(ctx: RequestContext, link: LinkRow): Promise<string | null> {
  if (link.kind !== 'bot' || !ctx.container.has(PARTNER_BOT_LINKS)) return null;
  return (await ctx.get(PARTNER_BOT_LINKS).botsOf([link.id])).get(link.id)?.id ?? null;
}

async function landsOn(db: Db, scope: PartnerScope, link: LinkRow, targets: NamedRegistry<ContentTarget>): Promise<LinkPageView['strip']['landsOn']> {
  const telegram = link.opensTelegram;
  if (link.target === null) return { label: 'Main page', title: null, position: null, telegram };
  const target = targets.find(link.target.kind);
  const { tenantId } = scope.org;
  const { key } = link.target;
  const item = target === undefined ? null : await asTenant(tenantId, () => target.describe({ db, tenantId }, key));
  return { label: target?.label ?? link.target.kind, title: item?.title ?? null, position: link.target.position ?? null, telegram };
}

export const getLinkPage = twin({
  id: 'links.page',
  summary: 'The page of one link: its figures, its counters and its strip in a range',
  input: z.object({ id: z.uuid(), range: rangeField }),
  output: linkPageSchema,
  async handle({ ctx, scope, input }) {
    const db = ctx.get(DB);
    const partner = await partnerRow(ctx, scope);
    const link = await ctx.get(PARTNER_LINKS).get(partner, input.id);
    const w = rangeWindow(input.range, ctx.get(CLOCK).date());
    const [counts, tags, strip, returningUsers, earned, lands, taken, domains, botId] = await Promise.all([
      linkCounts(db, partner, [link], w, await hiddenKinds(ctx, scope)),
      ctx.get(PARTNER_TAGS).ofRows('links', [link.id]),
      stripOf(db, partner, link, w),
      returningOf(db, partner, link, w),
      seesFigure(scope, 'settlements') ? earnedOf(db, partner, link, w) : Promise.resolve(undefined),
      landsOn(db, scope, link, ctx.get(CONTENT_TARGETS)),
      ctx.get(PARTNER_OFFERS).taken([link.id]),
      domainsOf(ctx, [link]),
      botOf(ctx, link),
    ]);
    const domain = domains.get(link.id);
    return {
      link: linkView(link, facesOf(link, shareOptionsOf(ctx), domain), counts.get(link.id), tags.get(link.id), taken.get(link.id), domain),
      currency: partner.currency,
      counters: { newUsers: strip.registered, returningUsers, ...(earned !== undefined ? { earnedMinor: earned } : {}) },
      strip: { landsOn: lands, ...strip },
      botId,
    };
  },
});

/** Mounts the link page route: `links.read`, the operator `partners.read`. */
export function mountLinkPageTwins(t: TwinBuilder): void {
  t.mountTwin('/links/:id/page', getLinkPage, { leaf: 'links.read', operator: 'partners.read' });
}

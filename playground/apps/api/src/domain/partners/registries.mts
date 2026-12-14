// The partner program entries of the playground product, a podcast app: the episode content
// target, the welcome credits offer, the "episodes heard" goal condition and usage counter, the
// listening funnel and the plan names of payments. No module holds these words; the provider
// registers them after `partnersProvider`, and every partner page reads them from the registries.
import { type Db, sql } from '@launchwrighthq/db';
import { provider, z } from '@launchwrighthq/kernel';
import {
  CONTENT_TARGETS,
  type ContentTarget,
  facts,
  FUNNELS,
  type Funnel,
  GOAL_CONDITIONS,
  type GoalCondition,
  OFFER_KINDS,
  type OfferKind,
  PAYMENT_LABELS,
  type PaymentLabel,
  USAGE_COUNTERS,
  type UsageCounter,
} from '@launchwrighthq/partners';
import { creditGrants } from '@playground/db/schema/credits';

/** The episodes of the playground catalogue. */
export const EPISODES = [
  { key: 'ep-1', title: 'Pilot: the night shift', art: null },
  { key: 'ep-2', title: 'The long road home', art: null },
  { key: 'ep-3', title: 'Questions from listeners', art: null },
] as const;

/** The episodes that a user finished: the `content.completed` facts of the user. */
async function episodesHeard(db: Db, tenantId: string, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(facts)
    .where(sql`${facts.tenantId} = ${tenantId} and ${facts.userId} = ${userId} and ${facts.kind} = 'content.completed'`);
  return row?.n ?? 0;
}

export const episodeTarget: ContentTarget = {
  name: 'podcast_episode',
  label: 'Podcast episode',
  position: { label: 'Second', max: 7200 },
  search: async (_ctx, q, limit) => EPISODES.filter((e) => e.title.toLowerCase().includes(q.toLowerCase())).slice(0, limit),
  describe: async (_ctx, key) => EPISODES.find((e) => e.key === key) ?? null,
  resolve: (url) => {
    const key = /^\/episodes\/([a-z0-9-]+)$/.exec(url.pathname)?.[1];
    return key === undefined ? null : { kind: 'podcast_episode', key };
  },
  completed: (ctx) => episodesHeard(ctx.db, ctx.tenantId, ctx.userId),
};

/** Grants the credits of the offer once: the referral claim id keys the grant. */
export const welcomeCredits: OfferKind = {
  name: 'welcome_credits',
  label: 'Welcome credits',
  fields: z.object({ credits: z.number().int().min(1).max(1000) }),
  claim: async (input) => {
    await input.tx
      .insert(creditGrants)
      .values({ tenantId: input.tenantId, userId: input.userId, claimId: input.claimId, credits: input.fields.credits as number })
      .onConflictDoNothing();
  },
};

export const episodesHeardCondition: GoalCondition = {
  name: 'episodes_heard',
  label: 'Episodes heard',
  params: z.object({ count: z.number().int().min(1).max(500) }).strict(),
  met: async (ctx, p) => (await episodesHeard(ctx.db, ctx.tenantId, ctx.userId)) >= (p.count as number),
};

export const listeningFunnel: Funnel = {
  name: 'listening',
  label: 'Listening',
  steps: [
    { key: 'started', label: 'Started an episode', kinds: ['content.started_first'] },
    { key: 'finished', label: 'Finished an episode', kinds: ['content.completed'] },
  ],
};

export const episodesHeardCounter: UsageCounter = {
  name: 'episodes_heard',
  label: 'Episodes heard',
  read: (ctx, userId) => episodesHeard(ctx.db, ctx.tenantId, userId),
};

/** A subscription is the Podcast Plus plan; a single payment buys an episode pack. */
export const podcastPlans: PaymentLabel = {
  name: 'podcast_plans',
  labels: async (_ctx, payments) => new Map(payments.map((p) => [p.paymentId, p.mode === 'subscription' ? 'Podcast Plus' : 'Episode pack'])),
};

/** Registers each entry in its registry of `partners`. A second run refuses each one as a duplicate. */
export const podcastPartnerProvider = provider({
  name: 'podcast-partners',
  requires: ['partners'],
  register(app) {
    app.get(CONTENT_TARGETS).register(episodeTarget);
    app.get(OFFER_KINDS).register(welcomeCredits);
    app.get(GOAL_CONDITIONS).register(episodesHeardCondition);
    app.get(FUNNELS).register(listeningFunnel);
    app.get(USAGE_COUNTERS).register(episodesHeardCounter);
    app.get(PAYMENT_LABELS).register(podcastPlans);
  },
});

// The partner program entries of the playground product, a podcast app: the episode content
// target with its asset source for landings, the episodes that online users play now, the brand
// arts of partner bots, the welcome credits offer, the "episodes heard" goal
// condition and usage counter, the listening funnel and the plan names of payments. No module holds these words; the provider
// registers them after `partnersProvider`, and every partner page reads them from the registries.
import { type Db, sql } from '@launchwrighthq/db';
import { optionalPeer, provider, type Token, z } from '@launchwrighthq/kernel';
import {
  ASSET_SOURCES,
  type AssetSource,
  CONTENT_NOW,
  CONTENT_TARGETS,
  type ContentNowProvider,
  type ContentTarget,
  facts,
  FUNNELS,
  type Funnel,
  GOAL_CONDITIONS,
  type GoalCondition,
  OFFER_KINDS,
  type OfferKind,
  PARTNER_BRAND_ARTS,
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

/** The words and the transcript of each episode: what a landing and the landing builder read. */
export const EPISODE_SHOW: Readonly<Record<string, { description: string; seconds: number; lines: Array<{ at: number; text: string }> }>> = {
  'ep-1': {
    description: 'A night nurse, a taxi driver and a baker talk about the hours when the city sleeps.',
    seconds: 1800,
    lines: [
      { at: 40, text: 'The first call comes in at two in the morning.' },
      { at: 410, text: 'Nobody sees the bread until it is on the shelf.' },
      { at: 1220, text: 'At five the street lights go out one by one.' },
    ],
  },
  'ep-2': {
    description: 'Three listeners drive home across the country and record the road.',
    seconds: 2100,
    lines: [
      { at: 60, text: 'We left before the sun came up.' },
      { at: 900, text: 'The radio lost the station at the border.' },
      { at: 1700, text: 'Home looked smaller than we remembered.' },
    ],
  },
  'ep-3': {
    description: 'The hosts answer the questions that listeners sent in.',
    seconds: 1500,
    lines: [
      { at: 30, text: 'The first question is about the night shift.' },
      { at: 700, text: 'Yes, the taxi driver still calls us.' },
      { at: 1300, text: 'Send your next question before Friday.' },
    ],
  },
};

/** A cover of one colour with the episode number, as a data address: the playground stores no art. */
const cover = (n: number, fill: string): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="${fill}"/><text x="360" y="660" font-size="160" text-anchor="middle" fill="#fff">${n}</text></svg>`)}`;

const episodeOf = (key: string) => {
  const index = EPISODES.findIndex((ep) => ep.key === key);
  const show = EPISODE_SHOW[key];
  const episode = EPISODES[index];
  return episode === undefined || show === undefined ? null : { number: index + 1, episode, show };
};

/** The still of one moment of an episode that the landing builder cuts: the episode and the second, on its cover colour. */
export const episodeStill = {
  id: 'podcast.still',
  version: '1',
  size: { width: 720, height: 1280 },
  schema: z.object({ subject: z.object({ kind: z.string(), key: z.string() }), part: z.number().int(), at: z.number(), locale: z.string().optional() }),
  render: (p: { subject: { key: string }; at: number }): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#3b2a6b"/><text x="360" y="640" font-size="72" text-anchor="middle" fill="#fff">${p.subject.key} ${Math.round(p.at)}s</text></svg>`,
};

/** The members of `@launchwrighthq/renderer` that the product reads. A project without `renderer` bundles none of it. */
interface RendererPeer {
  readonly RENDERER: Token<{ register(...templates: unknown[]): unknown }>;
  defineTemplate(def: typeof episodeStill): unknown;
}
const RENDERER_PACKAGE = '@launchwrighthq/renderer';

/** The assets of an episode for the landing templates, and its transcript for the landing builder. */
export const episodeAssets: AssetSource = {
  name: 'podcast_episode',
  assets: async (_ctx, key) => {
    const found = episodeOf(key);
    if (found === null) return null;
    const { number, episode, show } = found;
    return {
      title: episode.title,
      description: show.description,
      images: [
        { id: 'cover', url: cover(number, '#3b2a6b'), role: 'cover' },
        { id: 'studio', url: cover(number, '#1f5f5b') },
        { id: 'street', url: cover(number, '#6b3b2a') },
      ],
      clips: [],
      texts: { length: `${Math.round(show.seconds / 60)} minutes` },
      marks: [],
    };
  },
  builder: async (_ctx, key) => {
    const found = episodeOf(key);
    if (found === null) return null;
    return { title: found.episode.title, description: found.show.description, locale: 'en', parts: [{ number: 1, seconds: found.show.seconds, lines: found.show.lines }], cut: { still: episodeStill.id } };
  },
};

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

/** The episode that each online user plays: the `episode` key of the meta of its last presence beat. */
export const episodesNow: ContentNowProvider = {
  name: 'podcast_episode',
  label: 'Podcast episode',
  now: async ({ users }) => {
    const counts = new Map<string, number>();
    for (const u of users) {
      const key = u.meta['episode'];
      if (typeof key === 'string') counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return EPISODES.filter((e) => counts.has(e.key)).map((e) => ({ key: e.key, title: e.title, art: e.art, count: counts.get(e.key) ?? 0 }));
  },
};

/** The brand arts that a partner may pick as the welcome art of a bot. */
export const BRAND_ARTS = [
  { key: 'night-studio', title: 'Night studio', imageUrl: 'https://playground.test/arts/night-studio.png' },
  { key: 'open-road', title: 'Open road', imageUrl: 'https://playground.test/arts/open-road.png' },
] as const;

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

/** Registers each entry in its registry of `partners`. Boot adds the still template to `renderer` when that module is installed. A second run refuses each one as a duplicate. */
export const podcastPartnerProvider = provider({
  name: 'podcast-partners',
  requires: ['partners'],
  register(app) {
    app.get(CONTENT_TARGETS).register(episodeTarget);
    app.get(CONTENT_NOW).register(episodesNow);
    for (const art of BRAND_ARTS) app.get(PARTNER_BRAND_ARTS).register(art);
    app.get(ASSET_SOURCES).register(episodeAssets);
    app.get(OFFER_KINDS).register(welcomeCredits);
    app.get(GOAL_CONDITIONS).register(episodesHeardCondition);
    app.get(FUNNELS).register(listeningFunnel);
    app.get(USAGE_COUNTERS).register(episodesHeardCounter);
    app.get(PAYMENT_LABELS).register(podcastPlans);
  },
  async boot(app) {
    const renderer = await optionalPeer<RendererPeer>(RENDERER_PACKAGE, () => import(/* @vite-ignore */ RENDERER_PACKAGE));
    if (renderer !== undefined && app.has(renderer.RENDERER)) app.get(renderer.RENDERER).register(renderer.defineTemplate(episodeStill));
  },
});

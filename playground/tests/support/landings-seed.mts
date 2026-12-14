// The landings seed of the playground tests, on the fake domains driver and the fake llm: a domain
// of ours and one of the partner, both walked to live by the sync job; a private live landing of
// episode 1 with two variants and a landing link that shows both; a public landing of episode 2
// that waits in the request queue; and a builder draft of episode 3 whose moments the fake model
// proposed.
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Actor, type App, CLOCK } from '@launchwrighthq/kernel';
import { FakeChatDriver, LLM } from '@launchwrighthq/llm';
import {
  DOMAIN_SYNC_TASK,
  domains,
  type LandingRow,
  type LinkRow,
  PARTNER_BUILDER,
  PARTNER_BUILDER_RUNS,
  PARTNER_DOMAINS,
  PARTNER_LANDINGS,
  PARTNER_PLACEMENTS,
  PARTNER_TRACKING_LINKS,
  type PartnerRow,
  partners,
} from '@launchwrighthq/partners';
import { INTERVALS } from '@launchwrighthq/queue';
import { eq, inArray } from 'drizzle-orm';
import { SYSTEM } from './playground.mts';

const TENANT = DEFAULT_TENANT_ID;
/** The zone of ours that every partner of the tenant may use. */
export const OUR_ZONE = 'go.playground-links.test';
/** The name of the landing link of the seed. */
export const LANDING_LINK = 'Night shift page';
/** The hook of each variant of the private landing, in English. */
export const HOOKS = { a: ['The city sleeps', 'We stay up'], b: ['Who works at night', 'Hear them tonight'] } as const;
/** The beats of every variant: the generic template shows three. */
export const BEATS = [
  { title: 'The first call', line: 'The first call comes in at two in the morning.' },
  { title: 'Warm bread', line: 'Nobody sees the bread until it is on the shelf.' },
  { title: 'Lights out', line: 'At five the street lights go out one by one.' },
];

/** The answers of the fake model by schema name. Each moment is a second of the one part of an episode. */
export const MODEL_ANSWERS: Readonly<Record<string, unknown>> = {
  moments: {
    reply: 'I kept the first question, the taxi driver and the last call.',
    beats: BEATS.map((b, i) => ({ number: i + 1, summary: b.title })),
    moments: [
      { part: 1, at: 30, beat: 1, reason: 'The first question.' },
      { part: 1, at: 700, beat: 2, reason: 'The taxi driver.' },
      { part: 1, at: 1300, beat: 3, reason: 'The last call for questions.' },
    ],
  },
  words: { reply: 'Three hooks.', hooks: [0, 1, 2].map((i) => [`Question ${i + 1} tonight`, 'Listen to the answers']), beats: BEATS },
};

export interface SeededLandings {
  partner: PartnerRow;
  /** The partner's own domain and the zone of ours, both live. */
  domainId: string;
  zoneId: string;
  landing: LandingRow;
  link: LinkRow;
  slug: string;
  publicLanding: LandingRow;
  buildId: string;
}

/** The page document of the generic template: one variant per hook, with no cut, so each picture comes from the asset source. */
export function seedPage(ids: ReadonlyArray<keyof typeof HOOKS> = ['a', 'b']): Record<string, unknown> {
  return {
    variants: ids.map((id) => ({
      id,
      media: 'still',
      hero: {},
      beats: [],
      words: { en: { hook: [...HOOKS[id]], beats: BEATS, faq: [{ q: 'Is the first episode free?', a: 'Yes. Listen to it before you sign up.' }] } },
    })),
  };
}

/** Queues one answer of the fake model per call: the answer of the schema that the call names. */
export function scriptModel(app: App, calls: number): void {
  const driver = app.get(LLM).chatDriver('fake');
  if (!(driver instanceof FakeChatDriver)) throw new Error('the llm profile fake has no fake chat driver');
  for (let i = 0; i < calls; i += 1) driver.push((call) => ({ text: JSON.stringify(MODEL_ANSWERS[call.schema?.name ?? ''] ?? {}) }));
}

/** Runs the job of each queued run of a build now, as the worker would. */
export async function runQueued(app: App, buildId: string): Promise<void> {
  const runs = app.get(PARTNER_BUILDER_RUNS);
  for (const r of await runs.list(buildId)) if (r.status === 'queued') await runs.execute(r.id, `seed-${r.id}`);
}

/** Runs the domain sync job until no domain waits, 5 runs at most. Gives the runs that it took. */
export async function syncDomains(app: App): Promise<number> {
  for (let run = 1; run <= 5; run += 1) {
    const outcome = await app.get(INTERVALS).run(DOMAIN_SYNC_TASK);
    if (outcome !== 'ran') throw new Error(`the domain sync answered ${outcome}`);
    const [waiting] = await app.get(DB).select({ id: domains.id }).from(domains).where(inArray(domains.state, ['pending_zone', 'pending_cname', 'pending_cert']));
    if (waiting === undefined) return run;
  }
  throw new Error('a domain still waits after 5 runs of the domain sync');
}

/** The zone of ours: one per database, so a second seed takes the first one. */
async function ourZone(app: App, actor: Actor): Promise<string> {
  const [held] = await app.get(DB).select({ id: domains.id }).from(domains).where(eq(domains.hostname, OUR_ZONE));
  return held?.id ?? (await app.get(PARTNER_DOMAINS).addZone(TENANT, OUR_ZONE, actor)).id;
}

/** A builder draft of episode 3 whose moments the fake model proposed. The partner gets the builder switch. */
export async function seedBuild(app: App, partner: PartnerRow, owner: Actor): Promise<string> {
  await app.get(DB).update(partners).set({ landingBuilder: true }).where(eq(partners.id, partner.id));
  const switched = { ...partner, landingBuilder: true };
  const build = await app.get(PARTNER_BUILDER).create(switched, { subject: { kind: 'podcast_episode', key: 'ep-3' }, template: 'generic' }, owner, app.get(CLOCK).date());
  scriptModel(app, 1);
  await app.get(PARTNER_BUILDER_RUNS).start(switched, build.id, { kind: 'moments', key: `moments-${build.id}` }, owner);
  await runQueued(app, build.id);
  return build.id;
}

/** Seeds the landings of `partner`, whose owner is `owner`. */
export async function seedLandings(app: App, partner: PartnerRow, owner: Actor): Promise<SeededLandings> {
  const zoneId = await ourZone(app, SYSTEM);
  const domain = await app.get(PARTNER_DOMAINS).add(partner, `${partner.slug}.listen.test`, owner);
  await syncDomains(app);
  const service = app.get(PARTNER_LANDINGS);
  const made = await service.create({ tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast_episode', key: 'ep-1' }, template: 'generic', page: seedPage() }, owner);
  const landing = await service.publish(TENANT, made.id, 'private', owner);
  const link = await app.get(PARTNER_TRACKING_LINKS).create(partner, { name: LANDING_LINK, kind: 'landing', domain: domain.id }, owner);
  const variants = [
    { landingId: landing.id, variant: 'a', weight: 50 },
    { landingId: landing.id, variant: 'b', weight: 50 },
  ];
  const placement = await app.get(PARTNER_PLACEMENTS).save(partner, link, { offerDelayS: 8, variants }, owner);
  const asked = await service.create({ tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast_episode', key: 'ep-2' }, template: 'generic', page: seedPage(['a']) }, owner);
  const publicLanding = await service.publish(TENANT, asked.id, 'public', owner);
  const buildId = await seedBuild(app, partner, owner);
  return { partner, domainId: domain.id, zoneId, landing, link, slug: placement.slug, publicLanding, buildId };
}

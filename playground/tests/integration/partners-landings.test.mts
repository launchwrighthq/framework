// Partner domains and landings on the booted playground with the podcast product, the fake domains
// driver, the fake llm and the renderer: the domain sync job, the landing page of a landing link
// drawn by the generic template from the episode asset source, the sticky variant of a visitor, the
// landing funnel, and a builder run that publishes a landing.
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { CLOCK } from '@launchwrighthq/kernel';
import { domainLinks, domains, PARTNER_BUILDER, PARTNER_BUILDER_RUNS, PARTNER_DOMAINS, PARTNER_LANDINGS, PARTNER_TRACKING_LINKS, PARTNERS, type PartnerRow, partners } from '@launchwrighthq/partners';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EPISODE_SHOW, EPISODES } from '../../apps/api/src/domain/partners/registries.mts';
import { HOOKS, OUR_ZONE, runQueued, scriptModel, type SeededLandings, seedLandings, syncDomains } from '../support/landings-seed.mts';
import { type Booted, bootPlayground, request, signedIn, SYSTEM } from '../support/playground.mts';

const CSRF = 'l'.repeat(32);

let booted: Booted;
let seeded: SeededLandings;
beforeAll(async () => {
  booted = await bootPlayground();
  const partner = await newPartner('landings-p1');
  seeded = await seedLandings(booted.app, partner, actorOf(partner.ownerId));
});
afterAll(async () => booted?.app.shutdown());

const actorOf = (userId: string) => ({ userId, tenantId: DEFAULT_TENANT_ID, via: 'session' as const });

async function newPartner(slug: string): Promise<PartnerRow> {
  const owner = await signedIn(booted.app, []);
  return booted.app.get(PARTNERS).create({ tenantId: DEFAULT_TENANT_ID, ownerId: owner.userId, slug, name: `Partner ${slug}` }, SYSTEM);
}

interface PageJson {
  landingId: string;
  variant: string;
  template: string;
  subject: { kind: string; key: string; title: string };
  blocks: Array<{ kind: string; title?: string; hook?: string[]; description?: string; image?: string | null }>;
}

/** The page JSON of the seeded slug, with the visitor cookie of `cookie` when given. */
async function page(cookie?: string): Promise<{ body: PageJson; cookie: string | undefined }> {
  const res = await request(booted.hono, `/v1/landing/${seeded.slug}`, cookie === undefined ? {} : { headers: { cookie } });
  expect(res.status, await res.clone().text()).toBe(200);
  const set = res.headers.get('set-cookie');
  return { body: (await res.json()) as PageJson, cookie: set === null ? cookie : set.split(';')[0] };
}

describe('partner domains and landings of the playground', () => {
  it('walks a new partner domain to live through the sync job', async () => {
    const partner = await newPartner('landings-domain');
    const added = await booted.app.get(PARTNER_DOMAINS).add(partner, 'listen.landings-domain.test', actorOf(partner.ownerId));
    expect(added.state).not.toBe('live');
    // The fake driver moves a partner hostname one step per call: the add made the first step.
    expect(await syncDomains(booted.app)).toBe(2);
    const [row] = await booted.app.get(DB).select({ state: domains.state, tls: domains.tls }).from(domains).where(eq(domains.id, added.id));
    expect(row).toEqual({ state: 'live', tls: 'active' });
  });

  it('gives a new landing link the zone of ours when the dialog picks the automatic domain', async () => {
    const partner = await newPartner('landings-auto');
    const link = await booted.app.get(PARTNER_TRACKING_LINKS).create(partner, { name: 'Auto domain', kind: 'landing', domain: 'auto' }, actorOf(partner.ownerId));
    const [row] = await booted.app.get(DB).select({ hostname: domains.hostname }).from(domainLinks).innerJoin(domains, eq(domains.id, domainLinks.domainId)).where(eq(domainLinks.linkId, link.id));
    expect(row?.hostname).toBe(OUR_ZONE);
  });

  it('draws the landing page with the generic template from the episode asset source', async () => {
    const { body } = await page();
    const hero = body.blocks.find((b) => b.kind === 'hero');
    expect([body.template, body.subject, hero?.title, hero?.description, hero?.hook]).toEqual([
      'generic',
      { kind: 'podcast_episode', key: 'ep-1', title: EPISODES[0].title },
      EPISODES[0].title,
      EPISODE_SHOW['ep-1']?.description,
      [...HOOKS[body.variant as keyof typeof HOOKS]],
    ]);
    expect(hero?.image).toMatch(/^data:image\/svg\+xml,/);
    expect(body.blocks.map((b) => b.kind)).toEqual(['hero', 'proof', 'faq', 'closing']);
  });

  it('shows one visitor the same variant on every visit', async () => {
    const first = await page();
    const again = await Promise.all([1, 2, 3].map(() => page(first.cookie)));
    expect(again.map((p) => p.body.variant)).toEqual([first.body.variant, first.body.variant, first.body.variant]);
  });

  it('counts a step of the page in the landing funnel of the link', async () => {
    const visit = await page();
    const step = { kind: 'cta', landingId: visit.body.landingId, variant: visit.body.variant };
    const post = (): Promise<Response> =>
      request(booted.hono, `/v1/landing/${seeded.slug}/event`, { method: 'POST', headers: { cookie: `${visit.cookie ?? ''}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF, 'content-type': 'application/json' }, body: JSON.stringify(step) });
    expect(await (await post()).json()).toEqual({ recorded: true });
    expect(await (await post()).json()).toEqual({ recorded: false });
    const operator = await signedIn(booted.app, ['console.enter', 'partners.read']);
    const funnel = await request(booted.hono, `/v1/console/partners/${seeded.partner.slug}/links/${seeded.link.id}/landing/funnel?range=all`, {
      headers: { cookie: `${operator.cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF },
    });
    expect(funnel.status, await funnel.clone().text()).toBe(200);
    const rows = ((await funnel.json()) as { rows: Array<{ variant: string; steps: Record<string, number> }> }).rows;
    expect(rows.find((r) => r.variant === visit.body.variant)?.steps['cta']).toBe(1);
  });

  it('publishes a landing that a builder run on the fake llm made', async () => {
    const app = booted.app;
    const partner = { ...(await newPartner('landings-builder')), landingBuilder: true };
    const owner = actorOf(partner.ownerId);
    const builder = app.get(PARTNER_BUILDER);
    await app.get(DB).update(partners).set({ landingBuilder: true }).where(eq(partners.id, partner.id));
    const build = await builder.create(partner, { subject: { kind: 'podcast_episode', key: 'ep-2' }, template: 'generic' }, owner, app.get(CLOCK).date());
    const run = async (kind: string): Promise<void> => {
      await app.get(PARTNER_BUILDER_RUNS).start(partner, build.id, { kind, key: `${kind}-${build.id}` }, owner);
      await runQueued(app, build.id);
    };
    scriptModel(app, 2);
    await run('moments');
    await builder.update(partner, build.id, { step: 'cuts' }, owner);
    await run('cut');
    await builder.update(partner, build.id, { step: 'words' }, owner);
    await run('words');
    await builder.update(partner, build.id, { step: 'variants' }, owner);
    const runs = await app.get(PARTNER_BUILDER_RUNS).list(build.id);
    expect(runs.map((r) => [r.kind, r.status, r.error])).toEqual([
      ['moments', 'done', null],
      ['cut', 'done', null],
      ['words', 'done', null],
    ]);
    const out = await builder.publish(partner, build.id, 'private', owner, app.get(CLOCK).date());
    const landing = await app.get(PARTNER_LANDINGS).get(DEFAULT_TENANT_ID, out.landingId);
    expect([out.state, landing.state, landing.liveGeneration, landing.subject]).toEqual(['live', 'live', 1, { kind: 'podcast_episode', key: 'ep-2' }]);
  });
});

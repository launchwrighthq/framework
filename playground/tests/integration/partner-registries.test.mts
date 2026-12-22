// The partner registries on the booted playground with the entries of the podcast product: each
// registry takes its entry and refuses a second one of one name, the partner pages list the
// product words, the offer of a link grants credits once, and the usage counter gates a prompt.
import { asTenant, DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type App, z } from '@launchwrighthq/kernel';
import {
  CONTENT_TARGETS,
  FUNNELS,
  GOAL_CONDITIONS,
  OFFER_KINDS,
  PARTNER_FACT_HOOKS,
  PARTNER_PROMPTS,
  PARTNER_TRACKING_LINKS,
  PARTNERS,
  PAYMENT_LABELS,
  USAGE_COUNTERS,
} from '@launchwrighthq/partners';
import { creditGrants } from '@playground/db/schema/credits';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arrive, join } from '../support/partners-seed.mts';
import { type Booted, bootPlayground, request, signedIn, SYSTEM } from '../support/playground.mts';

const CSRF = 'r'.repeat(32);

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
});
afterAll(async () => booted?.app.shutdown());

const actorOf = (userId: string) => ({ userId, tenantId: DEFAULT_TENANT_ID, via: 'session' as const });

async function newPartner(app: App, slug: string) {
  const owner = await signedIn(app, []);
  return app.get(PARTNERS).create({ tenantId: DEFAULT_TENANT_ID, ownerId: owner.userId, slug, name: `Partner ${slug}` }, SYSTEM);
}

describe('the partner registries of the playground product', () => {
  it.each([
    ['content_target', (app: App) => app.get(CONTENT_TARGETS).register({ name: 'podcast_episode', label: 'Again', search: async () => [], describe: async () => null })],
    ['offer', (app: App) => app.get(OFFER_KINDS).register({ name: 'welcome_credits', label: 'Again', fields: z.object({}), claim: async () => undefined })],
    ['goal_condition', (app: App) => app.get(GOAL_CONDITIONS).register({ name: 'episodes_heard', label: 'Again', params: z.object({}), met: async () => true })],
    ['funnel', (app: App) => app.get(FUNNELS).register({ name: 'listening', label: 'Again', steps: [] })],
    ['usage_counter', (app: App) => app.get(USAGE_COUNTERS).register({ name: 'episodes_heard', label: 'Again', read: async () => 0 })],
    ['payment_label', (app: App) => app.get(PAYMENT_LABELS).register({ name: 'podcast_plans', labels: async () => new Map() })],
  ])('holds the product %s entry and refuses a second one', (what, add) => {
    expect(() => add(booted.app)).toThrow(expect.objectContaining({ code: `partners.${what}.duplicate` }));
  });

  it('shows the product words on the link dialog and the goal pages of a partner', async () => {
    const partner = await newPartner(booted.app, 'podcast-pages');
    const operator = await signedIn(booted.app, ['console.enter', 'partners.read']);
    const headers = { cookie: `${operator.cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF };
    const options = await request(booted.hono, `/v1/console/partners/${partner.slug}/links/options`, { headers });
    expect(options.status, await options.clone().text()).toBe(200);
    expect(await options.json()).toMatchObject({ targets: expect.arrayContaining([expect.objectContaining({ name: 'podcast_episode', label: 'Podcast episode' })]), offers: expect.arrayContaining([expect.objectContaining({ name: 'welcome_credits', label: 'Welcome credits' })]) });
    const conditions = await request(booted.hono, `/v1/console/partners/${partner.slug}/goals/conditions`, { headers });
    expect(((await conditions.json()) as { rows: Array<{ name: string; label: string }> }).rows).toContainEqual(expect.objectContaining({ name: 'episodes_heard', label: 'Episodes heard' }));
  });

  it('grants the welcome credits of a link once to a user who joins through it', async () => {
    const app = booted.app;
    const partner = await newPartner(app, 'podcast-offer');
    const link = await app.get(PARTNER_TRACKING_LINKS).create(partner, { name: 'Show notes', offer: { kind: 'welcome_credits', fields: { credits: 25 }, limit: null } }, actorOf(partner.ownerId));
    const userId = await join(app, await arrive(app, `https://playground.test/?ref=${link.token}`), 'Listener');
    const grants = await asTenant(DEFAULT_TENANT_ID, () => app.get(DB).select({ userId: creditGrants.userId, credits: creditGrants.credits }).from(creditGrants));
    expect(grants.filter((g) => g.userId === userId)).toEqual([{ userId, credits: 25 }]);
  });

  it('holds the goal prompt of a link until the listener heard an episode', async () => {
    const app = booted.app;
    const partner = await newPartner(app, 'podcast-prompt');
    const goalPrompt = { ask: 'email' as const, perDay: 1, rank: 0, gate: { counter: 'episodes_heard', atLeast: 1 } };
    const link = await app.get(PARTNER_TRACKING_LINKS).create(partner, { name: 'Trailer', goalPrompt }, actorOf(partner.ownerId));
    const userId = await join(app, await arrive(app, `https://playground.test/?ref=${link.token}`), 'Listener');
    expect(await app.get(PARTNER_PROMPTS).due(DEFAULT_TENANT_ID, userId)).toBeNull();
    await app.get(PARTNER_FACT_HOOKS).content({ tenantId: DEFAULT_TENANT_ID, userId, event: 'completed', target: { kind: 'podcast_episode', key: 'ep-1' } });
    expect((await app.get(PARTNER_PROMPTS).due(DEFAULT_TENANT_ID, userId))?.gate).toEqual({ counter: 'episodes_heard', label: 'Episodes heard', value: 1, atLeast: 1 });
  });
});

// Every product callback that gets a tenant id runs as that tenant, so its queries on tenant tables
// need no frame of their own. The services run here in the frame of another tenant.
import { asTenant, currentTenant } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { AccessHookRegistry } from '../../../src/services/access-hooks.mts';
import { type ContentNowProvider, contentNowOf } from '../../../src/services/content-now.mts';
import { LANDING_GALLERY, PARTNER_LANDINGS } from '../../../src/services/landings-provider.mts';
import { partnersRegistry } from '../../../src/services/registries.mts';
import {
  CONTENT_TARGETS,
  FACT_HOOKS,
  GOAL_CONDITIONS,
  GOAL_EVALUATOR,
  OFFER_KINDS,
  PARTNER_FACTS,
  PARTNER_FACT_HOOKS,
  PARTNER_GOALS,
  PARTNER_LINKS,
  PARTNER_PAYMENTS,
  PARTNER_PROMPTS,
  PARTNER_USERS,
  PAYMENT_LABELS,
  USAGE_COUNTERS,
  USER_COLUMNS,
} from '../../../src/services/registries-tokens.mts';
import { ASSET_SOURCES } from '../../../src/services/templates.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';
import { type LandingsApp, landingsApp } from '../../support/landings.mts';

const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';
const ALL = { from: null, to: null };

let t: GrowthApp;
let partner: PartnerRow;
let seen: Map<string, string | undefined>;
/** Records the ambient tenant of the callback `name`, and gives `value`. */
const mark = async <T,>(name: string, value: T): Promise<T> => {
  seen.set(name, currentTenant());
  return value;
};

describe('the callbacks of links, facts and goals', () => {
  beforeEach(async () => {
    seen = new Map();
    t = await growthApp({ product: false });
    partner = await t.partner((await t.signUp('owner')).userId);
    const { app } = t;
    app.get(CONTENT_TARGETS).register({ name: 'film', label: 'Film', search: () => mark('search', []), describe: () => mark('describe', { key: 'f1', title: 'Film', art: null }) });
    app.get(OFFER_KINDS).register({ name: 'gift', label: 'Gift', fields: z.object({}), claim: () => mark('claim', undefined) });
    app.get(GOAL_CONDITIONS).register({ name: 'watched', label: 'Watched', params: z.object({}), met: () => mark('met', false) });
    app.get(USER_COLUMNS).register({ name: 'films', label: 'Films', read: () => mark('column', new Map()) });
    app.get(PAYMENT_LABELS).register({ name: 'plans', labels: () => mark('labels', new Map()) });
    app.get(USAGE_COUNTERS).register({ name: 'films', label: 'Films', read: () => mark('counter', 1) });
    app.get(FACT_HOOKS).register({ name: 'reader', recorded: () => mark('fact', undefined) });
  });
  afterEach(async () => {
    await t.close();
  });

  it('runs each one as the tenant of the partner', async () => {
    await asTenant(OTHER_TENANT, async () => {
      const { app } = t;
      await app.get(PARTNER_GOALS).create(partner, { name: 'Watched', condition: { kind: 'watched' } }, SYSTEM);
      const link = await app.get(PARTNER_LINKS).create(
        partner,
        {
          name: 'Film',
          target: { kind: 'film', key: 'f1' },
          offer: { kind: 'gift', fields: {}, limit: null },
          goalPrompt: { ask: 'email', perDay: 1, rank: 0, gate: { counter: 'films', atLeast: 1 } },
        },
        { ...SYSTEM, userId: partner.ownerId },
      );
      const userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}`)).cookie);
      await app.get(PARTNER_FACT_HOOKS).paid(
        TENANT,
        { paymentId: 'p1', orderId: 'o1', driver: 'fake', amount: { currency: 'USD', minor: '1200' }, subject: { type: 'user', id: userId }, mode: 'payment', duplicate: false, renewal: false, trial: false },
        new Date('2026-12-13T10:00:00Z'),
      );
      await app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: 'checkout.started', subject: 'o1' });
      await app.get(GOAL_EVALUATOR).evaluateUser(TENANT, userId);
      await app.get(PARTNER_PROMPTS).due(TENANT, userId);
      await app.get(PARTNER_USERS).list(partner, { window: ALL, page: 1, pageSize: 10 });
      await app.get(PARTNER_PAYMENTS).list(partner, { window: ALL, page: 1, pageSize: 10 });
    });
    expect(Object.fromEntries(seen)).toEqual({ describe: TENANT, claim: TENANT, fact: TENANT, met: TENANT, counter: TENANT, column: TENANT, labels: TENANT });
  });
});

describe('the callbacks of landings', () => {
  let l: LandingsApp;
  beforeEach(async () => {
    seen = new Map();
    l = await landingsApp();
  });
  afterEach(async () => {
    await l.close();
  });

  it('reads the assets and the title of an item as the tenant of the landing', async () => {
    const owned = await l.partner((await l.signUp('owner')).userId);
    const assets = l.app.get(ASSET_SOURCES).find('podcast');
    const target = l.app.get(CONTENT_TARGETS).find('podcast');
    if (assets === undefined || target === undefined) throw new Error('the sample product has no podcast');
    const inner = { assets: assets.assets.bind(assets), describe: target.describe.bind(target) };
    assets.assets = async (ctx, key) => mark('assets', await inner.assets(ctx, key));
    target.describe = async (ctx, key) => mark('describe', await inner.describe(ctx, key));
    await asTenant(OTHER_TENANT, () => l.app.get(PARTNER_LANDINGS).create({ tenantId: TENANT, partnerId: owned.id, subject: { kind: 'podcast', key: 'p1' }, template: 'generic' }, { userId: owned.ownerId, tenantId: TENANT }));
    await asTenant(OTHER_TENANT, () => l.app.get(LANDING_GALLERY).cards(owned));
    assets.assets = inner.assets;
    target.describe = inner.describe;
    expect(Object.fromEntries(seen)).toEqual({ assets: TENANT, describe: TENANT });
  });
});

describe('the callbacks without an app', () => {
  it('runs a Content now provider and an access hook as the tenant of their input', async () => {
    seen = new Map();
    const registry = partnersRegistry<ContentNowProvider>('content_now');
    registry.register({ name: 'film', label: 'Film', now: () => mark('now', []) });
    const db = {} as Parameters<typeof contentNowOf>[1]['db'];
    await asTenant(OTHER_TENANT, () => contentNowOf(registry, { db, tenantId: TENANT, users: [{ userId: 'u-1', meta: {} }] }, 10));
    await asTenant(OTHER_TENANT, () => new AccessHookRegistry().add(() => mark('access', undefined)).run(db, { tenantId: TENANT, partnerId: 'p-1', userId: null, reason: 'partner-off', actor: SYSTEM }));
    expect(Object.fromEntries(seen)).toEqual({ now: TENANT, access: TENANT });
  });
});

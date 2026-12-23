import { claims } from '@launchwrighthq/referrals/schema';
import { fakeClock } from '@launchwrighthq/testing';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { facts, goals, integrationGoals, integrations, type LinkRow, type PartnerRow, partners } from '../../../src/schema.mts';
import { PARTNER_APP_PIXELS, PARTNER_FACT_HOOKS, PARTNER_FACTS, PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

/** The facts of the test: the sign-up, then the checkout, both inside the 48 hours before the clock. */
const REGISTERED_AT = new Date('2026-12-13T09:00:00Z');
const AT = new Date('2026-12-13T10:00:00Z');

let t: GrowthApp;
let partner: PartnerRow;
let link: LinkRow;
beforeEach(async () => {
  t = await growthApp({ clock: fakeClock('2026-12-13T12:00:00Z') });
  partner = await t.partner((await t.signUp('owner')).userId);
  link = await t.link(partner);
});
afterEach(async () => {
  await t.close();
});

async function pixel(type: string, settings: Record<string, unknown>, allLinks = true): Promise<string> {
  const [row] = await t.db
    .insert(integrations)
    .values({ tenantId: TENANT, partnerId: partner.id, type, name: type, allLinks, settings, createdBy: partner.ownerId })
    .returning({ id: integrations.id });
  return row?.id ?? '';
}

const META_ROWS = [
  { key: 'pageview', on: true, fbEvent: 'PageView', where: 'app' },
  { key: 'user.registered', on: true, fbEvent: 'CompleteRegistration', where: 'both' },
  { key: 'checkout.started', on: true, fbEvent: 'InitiateCheckout', where: 'app' },
  { key: 'content.started_first', on: true, fbEvent: 'ViewContent', where: 'server' },
];

async function joinedWithFacts(): Promise<{ userId: string; factOf: (kind: string) => Promise<string> }> {
  const visitor = await t.arrive(`/?ref=${link.token}`);
  const userId = await t.join('friend', visitor.cookie);
  await t.db.update(facts).set({ createdAt: REGISTERED_AT }).where(and(eq(facts.userId, userId), eq(facts.kind, 'user.registered')));
  const hooks = t.app.get(PARTNER_FACT_HOOKS);
  await hooks.checkout(TENANT, { orderId: 'o1', paymentId: 'p1', driver: 'fake', amount: { currency: 'USD', minor: '500' }, subject: { type: 'user', id: userId }, mode: 'payment' }, AT);
  await hooks.content({ tenantId: TENANT, userId, event: 'started', target: { kind: 'podcast', key: 'p1' } });
  const factOf = async (kind: string): Promise<string> => {
    const [row] = await t.db.select({ id: facts.id }).from(facts).where(and(eq(facts.userId, userId), eq(facts.kind, kind)));
    return row?.id ?? '';
  };
  return { userId, factOf };
}

describe('AppPixelService.pending', () => {
  it('gives no checkout row while the payments switch of the partner is off', async () => {
    await pixel('meta', { pixelId: '123456789012345', testCode: null, events: META_ROWS });
    const { userId } = await joinedWithFacts();
    const [pending] = await t.app.get(PARTNER_APP_PIXELS).pending(TENANT, userId);
    expect(JSON.stringify(pending?.events)).toContain('CompleteRegistration');
    expect(JSON.stringify(pending?.events)).not.toContain('InitiateCheckout');
  });

  it('gives no goal on payments while the payments switch of the partner is off', async () => {
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Paid', condition: { kind: 'paid' } }, SYSTEM);
    const id = await pixel('meta', { pixelId: '123456789012345', testCode: null, events: [{ key: 'goal.1', on: true, fbEvent: 'Subscribe', where: 'app' }] });
    const [goal] = await t.db.select().from(goals).where(eq(goals.partnerId, partner.id));
    await t.db.insert(integrationGoals).values({ tenantId: TENANT, integrationId: id, goalId: goal?.id ?? '' });
    const { userId } = await joinedWithFacts();
    await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: 'goal.1', at: AT });
    const events = async () => JSON.stringify(await t.app.get(PARTNER_APP_PIXELS).pending(TENANT, userId));
    expect(await events()).not.toContain('Subscribe');
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    expect(await events()).toContain('Subscribe');
  });

  it('fires the first payment of a user once and each later one', async () => {
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    await pixel('meta', { pixelId: '123456789012345', testCode: null, events: [{ key: 'user.paid_first', on: true, fbEvent: 'Purchase', where: 'app' }, { key: 'user.paid', on: true, fbEvent: 'Subscribe', where: 'app' }] });
    const visitor = await t.arrive(`/?ref=${link.token}`);
    const userId = await t.join('friend', visitor.cookie);
    const pay = (paymentId: string) =>
      t.app.get(PARTNER_FACT_HOOKS).paid(TENANT, { paymentId, orderId: paymentId, driver: 'fake', amount: { currency: 'USD', minor: '500' }, subject: { type: 'user', id: userId }, mode: 'payment', duplicate: false, renewal: false, trial: false }, new Date('2026-12-13T12:00:00Z'));
    await t.db.update(claims).set({ claimedAt: AT }).where(eq(claims.inviteeId, userId));
    await pay('p1');
    await pay('p2');
    const [pending] = await t.app.get(PARTNER_APP_PIXELS).pending(TENANT, userId);
    expect(pending?.events.map((e) => e.name)).toEqual(['Purchase', 'Subscribe']);
  });

  it('fires the first payment of a user on each Google receiver once when two rows name them', async () => {
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    const events = [{ key: 'user.paid_first', on: true, actionId: null, label: 'first', gaEvent: null, where: 'app' }, { key: 'user.paid', on: true, actionId: null, label: 'each', gaEvent: 'purchase', where: 'app' }];
    await pixel('google', { customerId: null, loginId: null, tagId: 'AW-1234567', measurementId: 'G-ABC1234', events });
    const visitor = await t.arrive(`/?ref=${link.token}`);
    const userId = await t.join('friend', visitor.cookie);
    await t.db.update(claims).set({ claimedAt: AT }).where(eq(claims.inviteeId, userId));
    const payment = { paymentId: 'p1', orderId: 'p1', driver: 'fake', amount: { currency: 'USD', minor: '500' }, subject: { type: 'user', id: userId }, mode: 'payment', duplicate: false, renewal: false, trial: false };
    await t.app.get(PARTNER_FACT_HOOKS).paid(TENANT, payment, new Date('2026-12-13T12:00:00Z'));
    const [pending] = await t.app.get(PARTNER_APP_PIXELS).pending(TENANT, userId);
    expect(pending?.events.flatMap((e) => [e.sendTo, e.gaEvent]).filter((v) => v !== undefined)).toEqual(['AW-1234567/first', 'purchase']);
  });

  it('gives the browser rows of each pixel once with the fact id as the event id', async () => {
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    const meta = await pixel('meta', { pixelId: '123456789012345', testCode: null, events: META_ROWS });
    const { userId, factOf } = await joinedWithFacts();
    const service = t.app.get(PARTNER_APP_PIXELS);
    expect(await service.pending(TENANT, userId)).toEqual([
      {
        integrationId: meta,
        type: 'meta',
        ids: { pixelId: '123456789012345' },
        pageview: 'PageView',
        events: [
          { eventId: await factOf('user.registered'), name: 'CompleteRegistration' },
          { eventId: await factOf('checkout.started'), name: 'InitiateCheckout', value: 5, currency: 'USD' },
        ],
      },
    ]);
    expect((await service.pending(TENANT, userId)).map((p) => [p.pageview, p.events])).toEqual([['PageView', []]]);
  });

  it('names the Ads conversion and the GA4 event of a Google row', async () => {
    const google = await pixel('google', {
      customerId: null,
      loginId: null,
      tagId: 'AW-1234567',
      measurementId: 'G-ABC1234',
      events: [{ key: 'user.registered', on: true, actionId: null, label: 'signup', gaEvent: 'sign_up', where: 'app' }],
    });
    const { userId, factOf } = await joinedWithFacts();
    expect(await t.app.get(PARTNER_APP_PIXELS).pending(TENANT, userId)).toEqual([
      {
        integrationId: google,
        type: 'google',
        ids: { tagId: 'AW-1234567', measurementId: 'G-ABC1234' },
        pageview: null,
        events: [{ eventId: await factOf('user.registered'), sendTo: 'AW-1234567/signup', gaEvent: 'sign_up' }],
      },
    ]);
  });

  it('leaves out a pixel that covers other links and gives nothing to a user of no partner', async () => {
    await pixel('meta', { pixelId: '123456789012345', testCode: null, events: META_ROWS }, false);
    const { userId } = await joinedWithFacts();
    expect(await t.app.get(PARTNER_APP_PIXELS).pending(TENANT, userId)).toEqual([]);
    const other = (await t.signUp('stranger')).userId;
    expect(await t.app.get(PARTNER_APP_PIXELS).pending(TENANT, other)).toEqual([]);
  });
});

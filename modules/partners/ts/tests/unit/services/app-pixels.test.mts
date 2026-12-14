import { fakeClock } from '@launchwrighthq/testing';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { facts, integrations, type LinkRow, type PartnerRow } from '../../../src/schema.mts';
import { PARTNER_APP_PIXELS, PARTNER_FACT_HOOKS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, TENANT } from '../../support/growth.mts';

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
  it('gives the browser rows of each pixel once with the fact id as the event id', async () => {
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
          { eventId: await factOf('checkout.started'), name: 'InitiateCheckout' },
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

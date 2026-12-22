import { z } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import { REFERRAL_CLAIMS } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type LinkOffer, type LinkRow, type PartnerRow, partners } from '../../../src/schema.mts';
import { attributionOf } from '../../../src/services/facts.mts';
import type { OfferClaim } from '../../../src/services/registries.mts';
import { OFFER_KINDS, PARTNER_LINKS, PARTNER_OFFERS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

const START = '2026-12-14T10:00:00.000Z';
const DAY_MS = 86_400_000;

let t: GrowthApp;
let clock: FakeClock;
let partner: PartnerRow;
let calls: OfferClaim[];
beforeEach(async () => {
  clock = fakeClock(START);
  t = await growthApp({ clock });
  partner = await t.partner((await t.signUp('owner')).userId);
  calls = [];
  t.app.get(OFFER_KINDS).register({
    name: 'bonus_hours',
    label: 'Bonus hours',
    fields: z.object({ hours: z.number().int().min(1) }),
    claim: async (input) => void calls.push(input),
  });
});
afterEach(async () => {
  await t.close();
});

const offerLink = (offer: LinkOffer): Promise<LinkRow> => t.app.get(PARTNER_LINKS).create(partner, { name: 'Offer', offer }, { ...SYSTEM, userId: partner.ownerId });

async function joined(link: LinkRow, subject: string): Promise<string> {
  const visitor = await t.arrive(`/?ref=${link.token}`);
  return t.join(subject, visitor.cookie);
}

describe('OfferService.take', () => {
  it('gives the offer of the link once and stores it on the claim', async () => {
    const link = await offerLink({ kind: 'bonus_hours', fields: { hours: 48 }, limit: null });
    const userId = await joined(link, 'friend');
    const claim = await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId);
    expect(claim?.offer).toEqual({ kind: 'bonus_hours', label: 'Bonus hours', fields: { hours: 48 }, linkId: link.id, takenAt: START });
    expect(calls.map((c) => [c.userId, c.linkId, c.claimId, c.fields])).toEqual([[userId, link.id, claim?.id, { hours: 48 }]]);
    const found = await attributionOf(t.db, TENANT, userId);
    const again = found === null ? 'no attribution' : await t.app.get(PARTNER_OFFERS).take(TENANT, userId, found);
    expect(again).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('stops giving the offer when the link reaches its limit', async () => {
    const link = await offerLink({ kind: 'bonus_hours', fields: { hours: 1 }, limit: 1 });
    const first = await joined(link, 'first');
    const second = await joined(link, 'second');
    expect((await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, first))?.offer).not.toBeNull();
    expect((await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, second))?.offer).toBeNull();
    expect(calls.map((c) => c.userId)).toEqual([first]);
    expect(await t.app.get(PARTNER_OFFERS).taken([link.id])).toEqual(new Map([[link.id, 1]]));
  });

  it('gives no offer through a partner that became a house partner', async () => {
    const link = await offerLink({ kind: 'bonus_hours', fields: { hours: 1 }, limit: null });
    await t.db.update(partners).set({ house: true }).where(eq(partners.id, partner.id));
    const userId = await joined(link, 'friend');
    expect((await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId))?.offer).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('OfferService.take under the offer caps of the partner', () => {
  const caps = (set: { offersEnabled?: boolean; offersMax?: number | null; offersPerDay?: number | null }) => t.db.update(partners).set(set).where(eq(partners.id, partner.id));
  const offerOf = async (userId: string) => (await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId))?.offer ?? null;

  it('gives no offer while the offers switch is off', async () => {
    const link = await offerLink({ kind: 'bonus_hours', fields: { hours: 1 }, limit: null });
    await caps({ offersEnabled: false });
    const userId = await joined(link, 'friend');
    expect(await offerOf(userId)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('stops at the lifetime cap across every link of the partner', async () => {
    const [a, b] = [await offerLink({ kind: 'bonus_hours', fields: { hours: 1 }, limit: null }), await offerLink({ kind: 'bonus_hours', fields: { hours: 2 }, limit: null })];
    await caps({ offersMax: 2 });
    const users = [await joined(a, 'one'), await joined(b, 'two'), await joined(a, 'three')];
    expect(calls.map((c) => c.userId)).toEqual(users.slice(0, 2));
    expect(await offerOf(users[2] as string)).toBeNull();
    expect(await t.app.get(PARTNER_OFFERS).given(partner.id)).toEqual({ lifetime: 2, lastDay: 2 });
  });

  it('stops at the cap per 24 hours and gives again a day later', async () => {
    const link = await offerLink({ kind: 'bonus_hours', fields: { hours: 1 }, limit: null });
    await caps({ offersPerDay: 1 });
    const first = await joined(link, 'first');
    const second = await joined(link, 'second');
    // `advance` would run each background task of the app for every minute of the day.
    clock.set(new Date(Date.parse(START) + DAY_MS).toISOString());
    const third = await joined(link, 'third');
    expect(calls.map((c) => c.userId)).toEqual([first, third]);
    expect(await offerOf(second)).toBeNull();
    expect(await t.app.get(PARTNER_OFFERS).given(partner.id)).toEqual({ lifetime: 2, lastDay: 1 });
  });
});

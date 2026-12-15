// The offer of a landing link: a sign-up gets it only through a landing hold that the visitor or the
// user claimed and that has not ended.
import { REFERRAL_CLAIMS } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { landingHolds, type LandingPlacementRow, type LinkRow, type PartnerRow } from '../../../src/schema.mts';
import { LANDING_HOLDS, PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { actorOf, Jar, type LandingsApp, landingsApp, TENANT } from '../../support/landings.mts';

const OFFER = { kind: 'free_month', fields: { days: 30 }, limit: null };
const HOURS = 24;

let t: LandingsApp;
let partner: PartnerRow;
let link: LinkRow;
let placement: LandingPlacementRow;

beforeEach(async () => {
  t = await landingsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  const landing = await t.liveLanding(partner);
  link = await t.landingLink(partner, { offer: OFFER });
  placement = await t.app.get(PARTNER_PLACEMENTS).save(partner, link, { variants: [{ landingId: landing.id, variant: 'a', weight: 100 }], offerHours: HOURS }, actorOf(partner.ownerId));
});
afterEach(async () => {
  await t.close();
});

/** A visitor that opened the page and, with `hold`, holds the offer. Gives its jar and the hold id. */
async function visit(opts: { hold: boolean }): Promise<{ jar: Jar; holdId: string | null }> {
  const jar = new Jar();
  await t.call(`/v1/landing/${placement.slug}`, { jar });
  if (!opts.hold) return { jar, holdId: null };
  const res = await t.call(`/v1/landing/${placement.slug}/offer/hold`, { jar, json: {} });
  return { jar, holdId: (await res.json()).offer.hold.id };
}

const claim = (jar: Jar, holdId: string, token?: string) => t.call('/v1/landing/offer/claim', { jar, json: { hold: holdId }, ...(token !== undefined ? { token } : {}) });
const offerOf = async (userId: string) => (await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId))?.offer ?? null;

describe('OfferService.take for a landing link', () => {
  it('gives the offer of a hold that the visitor claimed before the sign-up and names the user on it', async () => {
    const { jar, holdId } = await visit({ hold: true });
    await claim(jar, holdId as string);
    const { userId } = await t.join('friend', jar);
    expect(await offerOf(userId)).toEqual({ kind: 'free_month', label: 'Free month', fields: OFFER.fields, linkId: link.id, takenAt: t.clock.date().toISOString() });
    const [hold] = await t.db.select().from(landingHolds).where(eq(landingHolds.id, holdId as string));
    expect(hold?.userId).toBe(userId);
  });

  it('gives nothing for a hold that nobody claimed, or for no hold', async () => {
    const held = await visit({ hold: true });
    expect(await offerOf((await t.join('held', held.jar)).userId)).toBeNull();
    const plain = await visit({ hold: false });
    expect(await offerOf((await t.join('plain', plain.jar)).userId)).toBeNull();
  });

  it('gives nothing for a claimed hold that ended before the sign-up', async () => {
    const { jar, holdId } = await visit({ hold: true });
    await claim(jar, holdId as string);
    await t.clock.advance(HOURS * 3_600_000);
    expect(await offerOf((await t.join('late', jar)).userId)).toBeNull();
  });

  it('gives the offer when a user who joined through the link claims the hold signed in', async () => {
    const { jar, holdId } = await visit({ hold: true });
    const { userId, token } = await t.join('friend', jar);
    expect(await offerOf(userId)).toBeNull();
    expect((await claim(jar, holdId as string, token)).status).toBe(200);
    expect(await offerOf(userId)).toMatchObject({ kind: 'free_month', linkId: link.id });
  });
});

describe('LandingHoldService.claimedBy', () => {
  it('keeps the holds of one link and leaves out an unclaimed hold', async () => {
    const { jar, holdId } = await visit({ hold: true });
    const { userId } = await t.join('friend', jar);
    const holds = t.app.get(LANDING_HOLDS);
    const [row] = await t.db.select().from(landingHolds).where(eq(landingHolds.id, holdId as string));
    expect(await holds.claimedBy(userId, { visitorId: row?.visitorId ?? null })).toBeNull();
    await claim(jar, holdId as string);
    expect((await holds.claimedBy(userId, { visitorId: row?.visitorId ?? null, linkId: link.id }))?.id).toBe(holdId);
    expect(await holds.claimedBy(userId, { visitorId: row?.visitorId ?? null, linkId: partner.id })).toBeNull();
  });
});

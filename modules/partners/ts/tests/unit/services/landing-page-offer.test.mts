// The offer of a landing link: a sign-up gets it only through a landing hold that the visitor or the
// user claimed and that has not ended.
import { randomBytes } from 'node:crypto';
import { VISITORS } from '@launchwrighthq/auth';
import { type Arrival, REFERRAL_CAPTURE, REFERRAL_CLAIMS } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { landingHolds, type LandingPlacementRow, type LinkRow, type PartnerRow } from '../../../src/schema.mts';
import { LANDING_HOLDS, PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import type { LandingPageAnswer } from '../../../src/services/landing-page.mts';
import { actorOf, Jar, type LandingsApp, landingsApp, TENANT, VISITOR_COOKIE } from '../../support/landings.mts';

const OFFER = { kind: 'free_month', fields: { days: 30 }, limit: null };
const HOURS = 24;

let t: LandingsApp;
let partner: PartnerRow;
let link: LinkRow;
let placement: LandingPlacementRow;

beforeEach(async () => {
  t = await landingsApp({ bot: 'podcasts_bot' });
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
    t.clock.set(new Date(t.clock.now() + HOURS * 3_600_000).toISOString());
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

/** The page after a guest claimed its offer, with the addresses of its doors. */
async function claimedPage(): Promise<{ page: LandingPageAnswer; holdId: string }> {
  const { jar, holdId } = await visit({ hold: true });
  await claim(jar, holdId as string);
  const page = (await (await t.call(`/v1/landing/${placement.slug}`, { jar })).json()) as LandingPageAnswer;
  return { page, holdId: holdId as string };
}

/** A new visitor on another host or in the Mini App that arrives through the address of a door. */
async function arrive(address: string): Promise<Jar> {
  const url = new URL(address);
  const startParam = url.searchParams.get('startapp');
  const arrival: Arrival = startParam === null ? { kind: 'web', url: address } : { kind: 'telegram', startParam };
  const cookie = randomBytes(32).toString('base64url');
  const visitor = await t.app.get(VISITORS).touch(TENANT, cookie);
  await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, arrival);
  const jar = new Jar();
  jar.cookies.set(VISITOR_COOKIE, cookie);
  return jar;
}

describe('OfferService.take for a hold that a door carries', () => {
  beforeEach(async () => {
    placement = await t.app.get(PARTNER_PLACEMENTS).save(partner, link, { door: 'telegram', secondaryDoor: 'web' }, actorOf(partner.ownerId));
  });

  it('gives the offer to a guest who claimed it on the page and signs up in Telegram', async () => {
    const { page, holdId } = await claimedPage();
    const { userId } = await t.join('friend', await arrive(page.cta as string));
    expect(await offerOf(userId)).toMatchObject({ kind: 'free_month', linkId: link.id });
    const [hold] = await t.db.select().from(landingHolds).where(eq(landingHolds.id, holdId));
    expect(hold?.userId).toBe(userId);
  });

  it('gives the offer to a guest who claimed it on the page and signs up on another host', async () => {
    const { page } = await claimedPage();
    const { userId } = await t.join('friend', await arrive(page.secondary?.url as string));
    expect(await offerOf(userId)).toMatchObject({ kind: 'free_month', linkId: link.id });
  });

  it('gives nothing to a second sign-up through the same address', async () => {
    const { page } = await claimedPage();
    expect(await offerOf((await t.join('friend', await arrive(page.cta as string))).userId)).not.toBeNull();
    expect(await offerOf((await t.join('thief', await arrive(page.cta as string))).userId)).toBeNull();
  });

  it('gives nothing for an address made from the id of a hold', async () => {
    const { page, holdId } = await claimedPage();
    const forged = new URL(page.secondary?.url as string);
    expect(forged.searchParams.get('hold')).toMatch(/^[0-9a-f-]{36}$/);
    expect(forged.searchParams.get('hold')).not.toBe(holdId);
    forged.searchParams.set('hold', holdId);
    expect(await offerOf((await t.join('thief', await arrive(forged.toString()))).userId)).toBeNull();
  });

  it('gives nothing while the hold has no claim', async () => {
    const unclaimed = await visit({ hold: true });
    const page = (await (await t.call(`/v1/landing/${placement.slug}`, { jar: unclaimed.jar })).json()) as LandingPageAnswer;
    expect(await offerOf((await t.join('early', await arrive(page.cta as string))).userId)).toBeNull();
  });

  it('gives nothing through another link', async () => {
    const other = await t.landingLink(partner, { offer: OFFER });
    const moved = new URL((await claimedPage()).page.secondary?.url as string);
    moved.searchParams.set('ref', other.token);
    expect(await offerOf((await t.join('mover', await arrive(moved.toString()))).userId)).toBeNull();
  });

  it('gives nothing after the end of the hold', async () => {
    const late = await claimedPage();
    t.clock.set(new Date(t.clock.now() + HOURS * 3_600_000).toISOString());
    expect(await offerOf((await t.join('late', await arrive(late.page.cta as string))).userId)).toBeNull();
  });
});

describe('LandingHoldService.bindUser', () => {
  it('names the first user only', async () => {
    const { holdId } = await claimedPage();
    const holds = t.app.get(LANDING_HOLDS);
    const [first, second] = ['0190f0f0-0000-7000-8000-000000000001', '0190f0f0-0000-7000-8000-000000000002'];
    expect([await holds.bindUser(holdId, first as string), await holds.bindUser(holdId, second as string), await holds.bindUser(holdId, first as string)]).toEqual([true, false, true]);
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

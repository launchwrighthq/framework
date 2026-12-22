// A guest reads a landing page, claims its offer before any sign-up and goes on to Telegram. The
// Telegram account has no cookie of the page, so the button carries the hold, and the sign-up there
// gets the credits once.
import { asTenant, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { PARTNER_LANDINGS } from '@launchwrighthq/partners';
import { doorWithHold } from '@launchwrighthq/partners/client';
import { creditGrants } from '@playground/db/schema/credits';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Journey, startJourney } from '../support/journey.mts';
import { seedPage } from '../support/landings-seed.mts';

const CREDITS = 25;

let j: Journey;
let page: string;
beforeAll(async () => {
  j = await startJourney();
  const session = await j.openPartner(await j.signUp('offer-owner'), 'offers', { model: 'share', shareBp: 2_000, currency: 'USD' });
  const actor = { userId: session.userId, tenantId: DEFAULT_TENANT_ID, via: 'session' as const };
  const partner = await j.partnerOf(session);
  const landings = j.app.get(PARTNER_LANDINGS);
  const made = await landings.create({ tenantId: DEFAULT_TENANT_ID, partnerId: partner.id, subject: { kind: 'podcast_episode', key: 'ep-1' }, template: 'generic', page: seedPage(['a']) }, actor);
  const landing = await landings.publish(DEFAULT_TENANT_ID, made.id, 'private', actor);
  const link = await j.partner('/links', session, {
    json: {
      name: 'Offer page',
      kind: 'landing',
      offer: { kind: 'welcome_credits', fields: { credits: CREDITS } },
      landing: { door: 'telegram', offerHours: 24, variants: [{ landingId: landing.id, variant: 'a', weight: 100 }] },
    },
  });
  page = link.faces.find((f: { kind: string }) => f.kind === 'landing').url;
});
afterAll(async () => j?.app.shutdown());

const creditsOf = async (userId: string): Promise<number[]> => (await asTenant(DEFAULT_TENANT_ID, () => j.db.select({ credits: creditGrants.credits }).from(creditGrants).where(eq(creditGrants.userId, userId)))).map((g) => g.credits);

describe('the offer of a landing page', () => {
  it('grants the credits once to a guest who claims it and signs up in Telegram', async () => {
    const slug = new URL(page).pathname.split('/').at(-1);
    const { browser } = await j.open(page);
    const { cta } = await j.ask(`/v1/landing/${slug}?query=`, browser);
    const { offer } = await j.ask(`/v1/landing/${slug}/offer/hold`, browser, { json: {} });
    const { hold } = await j.ask('/v1/landing/offer/claim', browser, { json: { hold: offer.hold.id } });
    expect(hold.claimed).toBe(true);

    const door = doorWithHold(cta, hold);
    const reader = await j.openTelegram(door, 91_201, 'Offer reader');
    expect(await creditsOf(reader.userId)).toEqual([CREDITS]);

    const second = await j.openTelegram(door, 91_202, 'Second reader');
    expect(await creditsOf(second.userId)).toEqual([]);
  });
});

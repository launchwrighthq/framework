// The app routes of a landing page on the test app: the page JSON of the generic template, the
// variant that the visitor cookie keeps, the steps, the preview token and the offer hold and claim.
import { REFERRAL_CLAIMS } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { landingEvents, type LandingPlacementRow, type LinkRow, links, type PartnerRow } from '../../../src/schema.mts';
import type { LandingPageAnswer } from '../../../src/services/landing-page.mts';
import { PREVIEW_TTL_MS, signPreview } from '../../../src/services/landing-page-token.mts';
import { LANDING_EVENTS, PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { actorOf, Jar, type LandingsApp, landingsApp, PODCAST_ASSETS, TENANT } from '../../support/landings.mts';

const SECRET = 'a-test-secret-that-is-long-enough-1234';
const OFFER = { kind: 'free_month', fields: { days: 30 }, limit: null };

let t: LandingsApp;
let partner: PartnerRow;
let link: LinkRow;
let placement: LandingPlacementRow;
let landingId: string;

const page = async (jar: Jar, query = '') => {
  const res = await t.call(`/v1/landing/${placement.slug}${query}`, { jar });
  return { status: res.status, body: (await res.json()) as LandingPageAnswer };
};

beforeEach(async () => {
  t = await landingsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  landingId = (await t.liveLanding(partner)).id;
  link = await t.landingLink(partner, { offer: OFFER });
  const variants = [
    { landingId, variant: 'a', weight: 50 },
    { landingId, variant: 'b', weight: 50 },
  ];
  placement = await t.app.get(PARTNER_PLACEMENTS).save(partner, link, { variants, door: 'web', secondaryDoor: 'pwa', offerHours: 24 }, actorOf(partner.ownerId));
});

afterEach(async () => {
  await t.close();
});

describe('GET /v1/landing/:slug', () => {
  it('answers the page JSON of the generic template with the asset source of the item', async () => {
    const { status, body } = await page(new Jar(), '?click=ad-77&lang=en');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      slug: placement.slug,
      landingId,
      template: 'generic',
      locale: 'en',
      gate: null,
      subject: { kind: 'podcast', key: 'p1', title: PODCAST_ASSETS.p1?.title },
      door: 'web',
      opensIn: 'same',
      forward: ['click_id'],
      offer: { kind: 'free_month', label: 'Free month', fields: OFFER.fields, delayS: 8, hours: 24, hold: null },
      capture: { kind: 'landing', token: link.token, landingId, language: 'en', clickId: 'ad-77' },
      preview: false,
    });
    expect(body.blocks.map((b) => b.kind)).toEqual(['hero', 'offer', 'proof', 'faq', 'closing']);
    const shown = `landing=${landingId}&variant=${body.variant}`;
    expect(body.cta).toBe(`https://app.example.com/?ref=${link.token}&c=ad-77&${shown}`);
    expect(body.secondary).toEqual({ door: 'pwa', url: `https://app.example.com/?ref=${link.token}&c=ad-77&${shown}&door=pwa` });
  });

  it('holds the referral of the page, so a sign-up claims through the variant that the visitor saw', async () => {
    const jar = new Jar();
    const { variant } = (await page(jar, '?click=ad-5')).body;
    const { userId } = await t.join('friend', jar);
    const claim = await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId);
    expect(claim).toMatchObject({ partnerLinkId: link.id, landingId, variant, clickId: 'ad-5' });
    await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: 'user.paid_first', linkId: link.id });
    const rows = await t.app.get(LANDING_EVENTS).funnel(link.id, { from: null, to: null });
    expect(rows.map((r) => [r.variant, r.registered, r.paid])).toEqual([[variant, 1, 1]]);
  });

  it('gives both doors and the claim what the address of the page carried', async () => {
    const params = [
      { name: 'click_id', from: 'kid', enabled: true, required: false },
      { name: 'utm_source', from: 'src', enabled: true, required: false },
    ];
    await t.db.update(links).set({ params }).where(eq(links.id, link.id));
    const jar = new Jar();
    const { body } = await page(jar, `?query=${encodeURIComponent('kid=Ab%2B9&src=ad news&gclid=g-1&other=x')}`);
    for (const url of [body.cta, body.secondary?.url]) {
      const query = Object.fromEntries(new URL(url as string).searchParams);
      expect(query).toMatchObject({ ref: link.token, c: 'Ab+9', utm_source: 'ad news', gclid: 'g-1' });
      expect(query).not.toHaveProperty('other');
    }
    const { userId } = await t.join('friend', jar);
    expect(await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId)).toMatchObject({ clickId: 'Ab+9', params: { utm_source: 'ad news', gclid: 'g-1' } });
  });

  it('sets the CSRF cookie that a page without one repeats on its writes', async () => {
    const res = await t.call(`/v1/landing/${placement.slug}`);
    const cookies = res.headers.getSetCookie();
    const csrf = cookies.find((c) => c.startsWith('__Host-lw_csrf='));
    expect(csrf).toMatch(/^__Host-lw_csrf=[A-Za-z0-9_-]{43}; Path=\/; Secure; SameSite=Lax$/);
    const value = (csrf as string).split(';')[0]?.split('=')[1] ?? '';
    const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
    const { variant } = (await res.json()) as LandingPageAnswer;
    const sent = await t.call(`/v1/landing/${placement.slug}/event`, { json: { kind: 'view', landingId, variant }, headers: { cookie, 'x-csrf-token': value } });
    expect(await sent.json()).toEqual({ recorded: true });
    expect((await t.call(`/v1/landing/${placement.slug}`, { jar: new Jar() })).headers.getSetCookie().some((c) => c.startsWith('__Host-lw_csrf='))).toBe(false);
  });

  it('keeps a click id of a network with its signs and drops one that is no click id', async () => {
    const click = `${'Aa9+/'.repeat(100)}==`;
    const { body } = await page(new Jar(), `?click=${encodeURIComponent(click)}`);
    expect(new URL(body.cta as string).searchParams.get('c')).toBe(click);
    const unfilled = await page(new Jar(), '?click=%7Bclick_id%7D');
    expect([unfilled.status, new URL(unfilled.body.cta as string).searchParams.get('c')]).toEqual([200, null]);
  });

  it('keeps one variant for the visitor of a cookie', async () => {
    const jar = new Jar();
    const first = (await page(jar)).body.variant;
    for (let i = 0; i < 5; i += 1) expect((await page(jar)).body.variant).toBe(first);
    expect(jar.cookies.size).toBeGreaterThan(0);
  });

  it('answers 404 for an unknown slug and a paused placement', async () => {
    expect((await t.call('/v1/landing/zzzzzzzz')).status).toBe(404);
    await t.app.get(PARTNER_PLACEMENTS).save(partner, link, { status: 'paused' }, actorOf(partner.ownerId));
    expect((await page(new Jar())).status).toBe(404);
  });
});

describe('POST /v1/landing/:slug/event', () => {
  it('writes each step of a visitor once', async () => {
    const jar = new Jar();
    const { variant } = (await page(jar)).body;
    const send = (kind: string) => t.call(`/v1/landing/${placement.slug}/event`, { jar, json: { kind, landingId, variant } });
    expect(await (await send('view')).json()).toEqual({ recorded: true });
    expect(await (await send('view')).json()).toEqual({ recorded: false });
    expect(await (await send('cta')).json()).toEqual({ recorded: true });
    const rows = await t.db.select().from(landingEvents).where(eq(landingEvents.placementId, placement.id));
    expect(rows.map((r) => [r.kind, r.variant]).sort()).toEqual([
      ['cta', variant],
      ['view', variant],
    ]);
  });

  it('refuses a variant that the page does not show', async () => {
    const jar = new Jar();
    await page(jar);
    const res = await t.call(`/v1/landing/${placement.slug}/event`, { jar, json: { kind: 'view', landingId, variant: 'z' } });
    expect(res.status).toBe(400);
  });
});

describe('GET /v1/landing/preview', () => {
  it('answers the page of a signed generation until the token expires', async () => {
    const { token } = signPreview(SECRET, { landingId, generation: 1, variant: 'b' }, t.clock.now());
    const res = await t.call(`/v1/landing/preview?t=${token}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: null, landingId, variant: 'b', preview: true, cta: null, offer: null, capture: null });
    await t.clock.advance(PREVIEW_TTL_MS);
    expect((await t.call(`/v1/landing/preview?t=${token}`)).status).toBe(404);
  });

  it('refuses a token that another key signed', async () => {
    const { token } = signPreview(`${SECRET}-other`, { landingId, generation: 1, variant: 'a' }, t.clock.now());
    expect((await t.call(`/v1/landing/preview?t=${token}`)).status).toBe(404);
  });
});

describe('POST /v1/landing/:slug/offer/hold and /v1/landing/offer/claim', () => {
  it('holds the offer once with its deadline and claims it once', async () => {
    const jar = new Jar();
    const { variant } = (await page(jar)).body;
    const hold = async () => (await (await t.call(`/v1/landing/${placement.slug}/offer/hold`, { jar, json: {} })).json()).offer.hold;
    const first = await hold();
    expect(first).toEqual({ id: expect.any(String), endsAt: new Date(t.clock.now() + 24 * 3_600_000).toISOString(), claimed: false, door: expect.any(String) });
    await t.clock.advance(60_000);
    expect(await hold()).toEqual(first);
    expect((await page(jar)).body.offer?.hold).toEqual(first);
    const claim = () => t.call('/v1/landing/offer/claim', { jar, json: { hold: first.id } });
    expect(await (await claim()).json()).toEqual({ hold: { ...first, claimed: true } });
    expect((await claim()).status).toBe(200);
    const claimed = await t.db.select().from(landingEvents).where(eq(landingEvents.kind, 'offer_claimed'));
    expect(claimed.map((r) => r.variant)).toEqual([variant]);
  });

  it('refuses a claim after the deadline and a claim from another visitor', async () => {
    const jar = new Jar();
    await page(jar);
    const held = (await (await t.call(`/v1/landing/${placement.slug}/offer/hold`, { jar, json: {} })).json()).offer.hold;
    const stranger = new Jar();
    await page(stranger);
    expect((await t.call('/v1/landing/offer/claim', { jar: stranger, json: { hold: held.id } })).status).toBe(404);
    await t.clock.advance(24 * 3_600_000);
    const late = await t.call('/v1/landing/offer/claim', { jar, json: { hold: held.id } });
    expect(late.status).toBe(410);
    expect((await late.json()).error.code).toBe('partners.landing_offer.expired');
  });
});

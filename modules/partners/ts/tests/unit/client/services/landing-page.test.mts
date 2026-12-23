// The landing queries of the partners client on a recorded fetch: the paths of the page, its steps
// and its offer, and the parser of the page JSON.
import { describe, expect, it } from 'vitest';
import { createPartnersClient, LandingAnswerError, PartnersClientError, parseLandingPage } from '../../../../src/client/index.mts';
import { doorWithHold } from '../../../../src/client/services/landing-page.mts';

const PAGE = {
  slug: 'ab12cd34',
  landingId: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d40',
  variant: 'a',
  template: 'generic',
  locale: 'en',
  gate: null,
  subject: { kind: 'podcast', key: 'p1', title: 'Night Shift' },
  blocks: [
    { kind: 'hero', title: 'Night Shift', hook: ['One', 'Two'], image: 'https://cdn.example.com/h.jpg', clip: null },
    { kind: 'offer' },
  ],
  door: 'web',
  opensIn: 'same',
  cta: 'https://app.example.com/?ref=Ab3dE',
  secondary: { door: 'telegram', url: 'https://t.me/app_bot?startapp=Ab3dE' },
  forward: ['click_id'],
  offer: { kind: 'free_month', label: 'Free month', fields: { days: 30 }, delayS: 8, hours: 24, hold: { id: 'h1', endsAt: '2026-03-03T10:00:00.000Z', claimed: false, door: '0193a5f4-7c1e-7b2a-8d3e-5f6a7b8c9d41' } },
  capture: { kind: 'landing', token: 'Ab3dE', landingId: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d40', variant: 'a', language: 'en', clickId: 'ad-77' },
  preview: false,
};

interface Sent {
  url: string;
  init: RequestInit;
}

function client(answer: Response) {
  const sent: Sent[] = [];
  const c = createPartnersClient({ baseUrl: 'https://api.example.com', csrf: () => 'csrf-1', fetch: async (url, init) => (sent.push({ url, init }), answer) });
  return { c, sent };
}

describe('parseLandingPage', () => {
  it('keeps the fields of each block as the template wrote them', () => {
    expect(parseLandingPage(PAGE)).toEqual(PAGE);
  });

  it('refuses a door, a block and an offer of the wrong shape', () => {
    expect(() => parseLandingPage({ ...PAGE, door: 'mail' })).toThrow(LandingAnswerError);
    expect(() => parseLandingPage({ ...PAGE, blocks: [{ title: 'no kind' }] })).toThrow(LandingAnswerError);
    expect(() => parseLandingPage({ ...PAGE, offer: { ...PAGE.offer, delayS: '8' } })).toThrow(LandingAnswerError);
  });
});

describe('doorWithHold', () => {
  const door = '0193a5f4-7c1e-7b2a-8d3e-5f6a7b8c9d41';
  const hold = { id: 'h1', endsAt: null, claimed: true, door };

  it('adds the hold to a web address and keeps its other keys', () => {
    expect(doorWithHold('https://app.example.com/?ref=Ab3dE&c=ad-7', hold)).toBe(`https://app.example.com/?ref=Ab3dE&c=ad-7&hold=${door}`);
  });

  it('adds the hold to a Telegram address once and keeps its other groups', () => {
    const once = doorWithHold('https://t.me/app_bot/app?startapp=c7__Ab3dE__ce_ad-7', hold);
    expect(once).toBe(`https://t.me/app_bot/app?startapp=c7__Ab3dE__ce_ad-7__h_${door.replaceAll('-', '')}`);
    expect(doorWithHold(once, hold)).toBe(once);
  });
});

describe('createPartnersClient landing queries', () => {
  it('reads the page of a slug with the click and the locale', async () => {
    const { c, sent } = client(Response.json(PAGE));
    expect(await c.landingPage('ab12cd34', { click: 'ad-77', lang: 'en' })).toEqual(PAGE);
    expect(sent[0]?.url).toBe('https://api.example.com/v1/landing/ab12cd34?click=ad-77&lang=en');
  });

  it('posts a step with its body and the CSRF header', async () => {
    const { c, sent } = client(Response.json({ recorded: true }));
    const step = { kind: 'cta' as const, landingId: PAGE.landingId, variant: 'a' };
    expect(await c.landingStep('ab12cd34', step)).toEqual({ recorded: true });
    expect(sent[0]).toMatchObject({ url: 'https://api.example.com/v1/landing/ab12cd34/event', init: { method: 'POST', body: JSON.stringify(step), headers: { 'x-csrf-token': 'csrf-1', 'content-type': 'application/json' } } });
  });

  it('holds and claims the offer of a page', async () => {
    const hold = { id: 'h1', endsAt: null, claimed: true, door: '0193a5f4-7c1e-7b2a-8d3e-5f6a7b8c9d41' };
    const claimed = client(Response.json({ hold }));
    expect(await claimed.c.claimLandingOffer('h1')).toEqual({ hold });
    expect([claimed.sent[0]?.url, claimed.sent[0]?.init.body]).toEqual(['https://api.example.com/v1/landing/offer/claim', JSON.stringify({ hold: 'h1' })]);
    const held = client(Response.json({ offer: PAGE.offer }));
    expect(await held.c.holdLandingOffer('ab12cd34')).toEqual({ offer: PAGE.offer });
    expect(held.sent[0]?.url).toBe('https://api.example.com/v1/landing/ab12cd34/offer/hold');
  });

  it('throws a client error with status 0 on a page of the wrong shape', async () => {
    const { c } = client(Response.json({ ...PAGE, preview: 'no' }));
    await expect(c.landingPage('ab12cd34')).rejects.toMatchObject({ status: 0, code: 'partners.client.answer' });
    await expect(client(Response.json({ ...PAGE, preview: 'no' })).c.landingPage('ab12cd34')).rejects.toBeInstanceOf(PartnersClientError);
  });

  it('throws the status and the code of an ended offer', async () => {
    const { c } = client(Response.json({ error: { code: 'partners.landing_offer.expired', message: 'The offer ended.' } }, { status: 410 }));
    await expect(c.claimLandingOffer('h1')).rejects.toMatchObject({ status: 410, code: 'partners.landing_offer.expired' });
  });
});

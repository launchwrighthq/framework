// The client queries of `partners` on a recorded fetch: the path, the CSRF header of a write, the
// answer check and the refusal of the server.
import { describe, expect, it } from 'vitest';
import { createPartnersClient, PartnersClientError, parseGoalPrompt, parsePendingPixels } from '../../../../src/client/index.mts';

interface Sent {
  url: string;
  init: RequestInit;
}

function client(answer: Response) {
  const sent: Sent[] = [];
  const c = createPartnersClient({ baseUrl: 'https://api.example.com', csrf: () => 'csrf-1', fetch: async (url, init) => (sent.push({ url, init }), answer) });
  return { c, sent };
}

describe('createPartnersClient', () => {
  it('reads me from the partners route', async () => {
    const { c, sent } = client(Response.json({ partnerConsole: true, role: 'member', slug: 'acme', name: 'Acme' }));
    expect(await c.me()).toEqual({ partnerConsole: true, role: 'member', slug: 'acme', name: 'Acme' });
    expect(sent[0]?.url).toBe('https://api.example.com/v1/partners/me');
  });

  it('posts the console link with the CSRF header', async () => {
    const { c, sent } = client(Response.json({ url: 'https://partners.example.com/enter#t=abc', expiresAt: '2026-12-13T10:05:00.000Z', slug: 'acme', role: 'owner' }));
    expect(await c.consoleLink()).toMatchObject({ slug: 'acme', role: 'owner' });
    expect(sent[0]?.init).toMatchObject({ method: 'POST', headers: { 'x-csrf-token': 'csrf-1' } });
  });

  it('throws the status and code of a refusal', async () => {
    const { c } = client(Response.json({ error: { code: 'partners.partner.none', message: 'This account belongs to no active partner.' } }, { status: 404 }));
    await expect(c.consoleLink()).rejects.toMatchObject({ status: 404, code: 'partners.partner.none' });
  });

  it('throws on an answer of the wrong shape', async () => {
    const { c } = client(Response.json({ partnerConsole: 'yes' }));
    await expect(c.me()).rejects.toBeInstanceOf(PartnersClientError);
  });

  it('reads the pending pixels from the pixels route', async () => {
    const answer = { pixels: [{ integrationId: 'i1', type: 'meta', ids: { pixelId: '123' }, pageview: 'PageView', events: [{ eventId: 'f1', name: 'Purchase', value: 9.99, currency: 'USD' }] }] };
    const { c, sent } = client(Response.json(answer));
    expect(await c.pendingPixels()).toEqual(answer);
    expect([sent[0]?.url, sent[0]?.init.method]).toEqual(['https://api.example.com/v1/partners/pixels', 'GET']);
  });

  it('reads the goal prompt from the prompt route', async () => {
    const answer = { prompt: { ask: 'pwa', perDay: 2, rank: 0, linkId: 'l1', gate: { counter: 'plays', label: 'Plays', value: 4, atLeast: 3 } } };
    const { c, sent } = client(Response.json(answer));
    expect(await c.prompt()).toEqual(answer);
    expect(sent[0]?.url).toBe('https://api.example.com/v1/partners/prompt');
  });
});

describe('parsePendingPixels', () => {
  it('keeps an absent optional field absent', () => {
    expect(parsePendingPixels({ pixels: [{ integrationId: 'i1', type: 'google', ids: { tagId: null, measurementId: 'G-ABC1234' }, pageview: null, events: [{ eventId: 'f1', gaEvent: 'sign_up' }] }] })).toEqual({
      pixels: [{ integrationId: 'i1', type: 'google', ids: { tagId: null, measurementId: 'G-ABC1234' }, pageview: null, events: [{ eventId: 'f1', gaEvent: 'sign_up' }] }],
    });
  });

  it.each([
    ['an unknown type', { pixels: [{ integrationId: 'i1', type: 'snap', ids: {}, pageview: null, events: [] }] }],
    ['an id that is a number', { pixels: [{ integrationId: 'i1', type: 'meta', ids: { pixelId: 123 }, pageview: null, events: [] }] }],
    ['a value that is a string', { pixels: [{ integrationId: 'i1', type: 'meta', ids: {}, pageview: null, events: [{ eventId: 'f1', value: '9' }] }] }],
    ['no pixels list', {}],
  ])('refuses an answer with %s', (_case, answer) => {
    expect(() => parsePendingPixels(answer)).toThrow(PartnersClientError);
  });
});

describe('parseGoalPrompt', () => {
  it('reads a null prompt and refuses an unknown ask', () => {
    expect(parseGoalPrompt({ prompt: null })).toEqual({ prompt: null });
    expect(() => parseGoalPrompt({ prompt: { ask: 'sms', perDay: 1, rank: 0, linkId: 'l1', gate: null } })).toThrow(PartnersClientError);
  });
});

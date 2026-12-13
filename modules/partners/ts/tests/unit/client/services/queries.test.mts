// The client queries of `partners` on a recorded fetch: the path, the CSRF header of a write, the
// answer check and the refusal of the server.
import { describe, expect, it } from 'vitest';
import { createPartnersClient, PartnersClientError } from '../../../../src/client/index.mts';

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
});

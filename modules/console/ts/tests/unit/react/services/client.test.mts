import { describe, expect, it } from 'vitest';
import { createConsoleClient } from '../../../../src/react/services/client.mts';

function recording(cookies: string) {
  const sent: { method: string; csrf: string | null }[] = [];
  const fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    sent.push({ method: init?.method ?? 'GET', csrf: new Headers(init?.headers).get('x-csrf-token') });
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { client: createConsoleClient({ fetch, cookies: () => cookies }), sent };
}

describe('createConsoleClient', () => {
  it('repeats the CSRF cookie in the header of each write', async () => {
    const { client, sent } = recording('theme=dark; __Host-lw_csrf=tok-7');
    await client.post('/tenants', { slug: 'acme' });
    await client.put('/settings/x', { value: 1 });
    await client.request('DELETE', '/domains/d-1');
    expect(sent).toEqual([
      { method: 'POST', csrf: 'tok-7' },
      { method: 'PUT', csrf: 'tok-7' },
      { method: 'DELETE', csrf: 'tok-7' },
    ]);
  });

  it('sends no CSRF header on a read or without the cookie', async () => {
    const withCookie = recording('__Host-lw_csrf=tok-7');
    await withCookie.client.get('/me');
    const without = recording('theme=dark');
    await without.client.post('/tenants', {});
    expect([...withCookie.sent, ...without.sent]).toEqual([
      { method: 'GET', csrf: null },
      { method: 'POST', csrf: null },
    ]);
  });
});

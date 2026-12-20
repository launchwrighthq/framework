import { describe, expect, it } from 'vitest';
import { type ConsoleFile, createConsoleClient } from '../../../../src/react/services/client.mts';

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

describe('createConsoleClient file answers', () => {
  function answering(res: () => Response) {
    const accepts: Array<string | null> = [];
    const fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      accepts.push(new Headers(init?.headers).get('accept'));
      return res();
    };
    const ended: string[] = [];
    const releases: string[] = [];
    const client = createConsoleClient({ fetch, onUnauthorized: () => ended.push('401') });
    client.onRelease((r) => releases.push(r));
    return { client, accepts, ended, releases };
  }

  it('gives the body, the file name and the content type of a file answer', async () => {
    const csv = 'at,action\n2026-12-01,sign-in\n';
    const { client, accepts } = answering(
      () => new Response(csv, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="audit-2026-12.csv"' } }),
    );
    const file = await client.request<ConsoleFile>('GET', '/audit', { query: { format: 'csv' }, as: 'file' });
    expect([file.name, file.type, await file.blob.text(), accepts]).toEqual(['audit-2026-12.csv', 'text/csv; charset=utf-8', csv, ['*/*']]);
  });

  it('prefers the encoded file name and gives null without a content-disposition', async () => {
    const named = answering(() => new Response('x', { headers: { 'content-disposition': `attachment; filename="plain.txt"; filename*=UTF-8''r%C3%A9sum%C3%A9.txt` } }));
    const bare = answering(() => new Response('x'));
    const [a, b] = [await named.client.request<ConsoleFile>('GET', '/f', { as: 'file' }), await bare.client.request<ConsoleFile>('GET', '/f', { as: 'file' })];
    expect([a.name, b.name, b.type]).toEqual(['résumé.txt', null, 'text/plain;charset=UTF-8']);
  });

  it('records the release and the 401 of a file request and throws its refusal', async () => {
    let release = 'r1';
    const { client, ended, releases } = answering(() =>
      release === 'r1'
        ? new Response('x', { headers: { 'x-lw-release': release } })
        : new Response(JSON.stringify({ error: { code: 'auth.session.expired', message: 'Signed out' } }), { status: 401, headers: { 'x-lw-release': release } }),
    );
    await client.request<ConsoleFile>('GET', '/f', { as: 'file' });
    release = 'r2';
    await expect(client.request<ConsoleFile>('GET', '/f', { as: 'file' })).rejects.toMatchObject({ status: 401, code: 'auth.session.expired' });
    expect([releases, ended]).toEqual([['r2'], ['401']]);
  });
});

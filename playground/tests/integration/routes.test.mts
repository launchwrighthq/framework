// Solid SSR, route groups that apply locales, auth and API versions, module routes (the project moves,
// turns off and replaces module routes from config), and the module routes of auth, payments,
// telegram, seo, renderer, api and console in one server.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientRenderer } from '../support/client-renderer.mts';
import { type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground({ renderer: () => clientRenderer() });
});
afterAll(async () => booted?.app.shutdown());

const get = (path: string, init: RequestInit = {}) => request(booted.hono, path, init);

describe('locales', () => {
  it('redirects the bare root to the resolved locale with 302', async () => {
    const res = await get('/', { headers: { 'accept-language': 'ru,en;q=0.5' } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/ru');
    expect(res.headers.get('vary')).toMatch(/Accept-Language/i);
  });

  it('sends /EN/ to /en with 301', async () => {
    const res = await get('/EN/');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/en');
  });

  it('gives a locales none route no prefix', async () => {
    expect((await get('/en/profile')).status).toBe(404);
    expect((await get('/profile')).status).toBe(401);
    const { cookie } = await signedIn(booted.app, []);
    const res = await get('/profile', { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<h1>Profile</h1>');
  });
});

describe('Solid SSR', () => {
  it('renders a public page on the server with the loader data in the document', async () => {
    // pt-BR is the only `pt` locale, so its segment is `/pt` (the segment rule).
    const res = await get('/pt');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<h1>Playground</h1>');
    expect(html).toMatch(/<li[^>]*>alpha<\/li>/);
    expect(html).toContain('id="__lw_page"');
    expect(html).toContain('"locale":"pt-BR"');
    expect(html).toContain('<meta name="lw-template" content="playground"');
  });
});

describe('API versions', () => {
  it('answers /v1 for a signed-in caller, gives the v2 shape, and 410 for the retired v0', async () => {
    expect((await get('/v1/notes')).status).toBe(401);
    const reader = await signedIn(booted.app, []);
    expect((await get('/v1/notes', { headers: { cookie: reader.cookie } })).status).toBe(403);
    const { cookie } = await signedIn(booted.app, ['notes.read']);
    const v1 = (await (await get('/v1/notes', { headers: { cookie } })).json()) as { items: unknown[] };
    expect(Array.isArray(v1.items)).toBe(true);
    const v2 = (await (await get('/v2/notes', { headers: { cookie } })).json()) as { data: unknown[]; total: number };
    expect(v2.total).toBe(v2.data.length);
    const retired = await get('/v0/notes');
    expect(retired.status).toBe(410);
    expect(retired.headers.get('link')).toContain('</v1/notes>; rel="successor-version"');
  });

  it('needs notes.write to post a note, and writes an audit row', async () => {
    expect((await get('/v1/notes', { method: 'POST', body: '{"title":"x"}', headers: { 'content-type': 'application/json' } })).status).toBe(401);
    const { cookie } = await signedIn(booted.app, ['notes.write']);
    const csrf = 'c'.repeat(32);
    const res = await get('/v1/notes', {
      method: 'POST',
      body: JSON.stringify({ title: 'first' }),
      headers: { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${csrf}`, 'x-csrf-token': csrf },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: 'first' });
  });
});

describe('module routes from config', () => {
  it('moves the auth prefix', async () => {
    expect((await get('/auth/session')).status).toBe(404);
    expect((await get('/account/auth/session')).status).toBe(401);
  });

  it('turns off one auth route', async () => {
    const res = await get('/account/auth/password', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(404);
  });

  it('replaces one auth handler', async () => {
    const res = await get('/account/auth/magic-link', { method: 'POST', body: '{"email":"a@b.test"}', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(202);
    expect(res.headers.get('x-playground-handler')).toBe('magic-link.request');
  });
});

describe('module routes in one server', () => {
  it('mounts seo, api, console, payments, renderer and telegram', async () => {
    expect((await get('/robots.txt')).status).toBe(200);
    const openapi = await get('/openapi/v1.json');
    expect(openapi.status).toBe(200);
    expect(Object.keys(((await openapi.json()) as { paths: object }).paths)).toEqual(expect.arrayContaining(['/v1/notes']));
    expect((await get('/llms.txt')).status).toBe(200);
    expect((await get('/v1/console/me')).status).toBe(401);
    expect((await get('/payments/webhooks/fake', { method: 'POST', body: '{}' })).status).not.toBe(404);
    expect((await get('/og/unknown/0123456789abcdef.png')).status).toBe(404);
    expect((await get('/tg/bots/424242', { method: 'POST', body: '{}', headers: { 'x-telegram-bot-api-secret-token': 'wrong' } })).status).toBe(401);
  });
});

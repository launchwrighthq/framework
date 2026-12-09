// The static export check: prerender() writes one file per route and locale, and
// _redirects matches the route groups.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildHonoApp, createLocaleResolver, HTTP_GUARDS, httpProvider, LOCALE_RESOLVER, PAGE_RENDERER, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { fileOf, prerender } from '../../../src/services/server.mts';

const LOCALES = ['en', 'pt-BR'];

const table = routes((r) => {
  r.group({ name: 'public', locales: 'prefix', ssr: true }, (g) => {
    g.page('/', 'home');
    g.page('/pricing', 'pricing', { cache: 'public, max-age=300' });
    g.page('/blog/:slug', 'post', { id: 'post' });
    g.page('/old-pricing', 'moved');
  });
  r.group({ name: 'legal' }, (g) => g.page('/terms', 'terms'));
  r.group({ name: 'account', auth: 'session' }, (g) => g.page('/account', 'account'));
  r.get('/v1/ping', () => ({ ok: true }));
});

async function site() {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger: jsonLogger({ write: () => undefined }) });
  app.instance(HTTP_GUARDS, [(route) => (route.auth === undefined ? undefined : { enforces: ['auth'], middleware: async () => new Response(null, { status: 401 }) })]);
  app.instance(PAGE_RENDERER, {
    async render(page, ctx) {
      if (page === 'moved') return new Response(null, { status: 302, headers: { location: `/${ctx.locale.toLowerCase()}/pricing` } });
      const slug = ctx.params.slug === undefined ? '' : ` ${ctx.params.slug}`;
      return new Response(`<html lang="${ctx.locale}"><title>${page}${slug}</title></html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  });
  await app.boot();
  app.instance(LOCALE_RESOLVER, createLocaleResolver({ supported: LOCALES }));
  return buildHonoApp(app, [table]);
}

describe('prerender', () => {
  it('writes one file per public route and locale and _redirects from the route groups', async () => {
    const out = await tmpDir();
    const hono = await site();
    const result = await prerender({
      routes: table,
      locales: LOCALES,
      out,
      fetch: (req) => hono.fetch(req),
      params: { post: [{ slug: 'hello' }] },
      headers: { 'X-Content-Type-Options': 'nosniff' },
    });
    expect(result.files).toEqual(['en.html', 'pt-br.html', 'en/pricing.html', 'pt-br/pricing.html', 'en/blog/hello.html', 'pt-br/blog/hello.html', 'terms.html']);
    expect(result.skipped).toEqual([]);
    expect(await readFile(join(out, 'pt-br', 'blog', 'hello.html'), 'utf8')).toBe('<html lang="pt-BR"><title>post hello</title></html>');
    expect(await readFile(join(out, '_redirects'), 'utf8')).toBe(
      ['/ /en 302', '/pricing /en/pricing 302', '/blog/:slug /en/blog/:slug 302', '/old-pricing /en/old-pricing 302', '/en/old-pricing /en/pricing 302', '/pt-br/old-pricing /pt-br/pricing 302', ''].join('\n'),
    );
    expect(await readFile(join(out, '_headers'), 'utf8')).toBe(
      ['/*', '  X-Content-Type-Options: nosniff', '/en/pricing', '  Cache-Control: public, max-age=300', '/pt-br/pricing', '  Cache-Control: public, max-age=300', ''].join('\n'),
    );
  });

  it('lists a route with parameters and no params as skipped', async () => {
    const out = await tmpDir();
    const hono = await site();
    const result = await prerender({ routes: table, locales: LOCALES, out, fetch: (req) => hono.fetch(req) });
    expect(result.skipped).toEqual([{ path: '/blog/:slug', reason: 'the path has parameters and params names no values for it' }]);
    expect(result.files).not.toContain('en/blog/hello.html');
  });

  it('redirects a locale-prefixed catch-all page with the splat in the target', async () => {
    const out = await tmpDir();
    const docs = routes((r) => r.group({ name: 'public', locales: 'prefix' }, (g) => g.page('/docs/*', 'docs')));
    const result = await prerender({ routes: docs, locales: LOCALES, out, fetch: async () => new Response('<html></html>') });
    expect(result.redirects).toEqual([
      { from: '/', to: '/en', status: 302 },
      { from: '/docs/*', to: '/en/docs/:splat', status: 302 },
    ]);
    expect(await readFile(join(out, '_redirects'), 'utf8')).toBe('/ /en 302\n/docs/* /en/docs/:splat 302\n');
  });

  it('writes the folder layout with an index file per path', () => {
    expect(fileOf('/en/pricing', 'folder')).toBe('en/pricing/index.html');
    expect(fileOf('/', 'folder')).toBe('index.html');
  });

  it('refuses a page that answers 404 with client.prerender.status', async () => {
    const out = await tmpDir();
    const missing = routes((r) => r.group({ name: 'public' }, (g) => g.page('/gone', 'gone')));
    await expect(
      prerender({ routes: missing, locales: LOCALES, out, fetch: async () => new Response('Not found', { status: 404 }) }),
    ).rejects.toMatchObject({ code: 'client.prerender.status', context: { path: '/gone', status: 404 } });
  });
});

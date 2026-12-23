// The route shell step of the edge app against a fake assets binding.
import type { Logger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { createEdgeApp, type EdgeAppOptions, shellStep } from '../../../../src/app/index.mts';
import * as segments from '../../../support/app/i18n.segments.mjs';
import { SIZING } from '../../../support/providers.mts';

const INDEX = '<!doctype html><html><head><title>Shell</title></head><body>app</body></html>';
const CHUNK = 'export const x = 1;';

/**
 * Models a Workers assets binding with `html_handling: 'auto-trailing-slash'` and
 * `not_found_handling: 'none'`: `/` gives index.html, `/index.html` gives `307 location: /`, a
 * present file gives 200, and any other path gives 404.
 */
function assetsBinding(files: Record<string, string> = { '/assets/app-abc.js': CHUNK }) {
  const seen: string[] = [];
  const fetch = async (input: Request | string): Promise<Response> => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    seen.push(path);
    if (path === '/') return new Response(INDEX, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (path === '/index.html') return new Response(null, { status: 307, headers: { location: '/' } });
    const body = files[path];
    if (body !== undefined) return new Response(body, { headers: { 'content-type': 'text/javascript' } });
    return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
  };
  return { seen, fetch };
}

interface Line {
  level: string;
  msg: string;
  fields?: object;
}

function recordingLogger(lines: Line[]): Logger {
  const at = (level: string) => (msg: string, fields?: object) => void lines.push({ level, msg, ...(fields !== undefined ? { fields } : {}) });
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error'), child() { return this; } };
}

function build(extra: Partial<EdgeAppOptions> = {}) {
  const origin: string[] = [];
  const lines: Line[] = [];
  const app = createEdgeApp({
    sizing: SIZING,
    origin: async (req) => {
      origin.push(`${req.method} ${new URL(req.url).pathname}`);
      return new Response('origin', { headers: { 'content-type': 'text/plain' } });
    },
    shell: {},
    logger: recordingLogger(lines),
    ...extra,
  });
  return { app, origin, lines };
}

const get = (path: string, init: RequestInit = {}) => new Request(`https://example.test${path}`, init);

describe('createEdgeApp shell step', () => {
  it('answers the root and a route with the shell and no redirect', async () => {
    const { app, origin } = build();
    const assets = assetsBinding();
    for (const path of ['/', '/reader/42']) {
      const res = await app.fetch(get(path), { ASSETS: assets });
      expect([path, res.status, res.headers.get('content-type'), await res.text()]).toEqual([path, 200, 'text/html; charset=utf-8', INDEX]);
    }
    expect(assets.seen).toEqual(['/', '/']);
    expect(origin).toEqual([]);
  });

  it('never asks the binding for /index.html when it serves a route', async () => {
    const { app } = build();
    const assets = assetsBinding();
    for (const path of ['/', '/reader/42', '/en/settings', '/a/b/c']) await app.fetch(get(path), { ASSETS: assets });
    expect(assets.seen).not.toContain('/index.html');
  });

  it('answers 502 with one log line when the shell fetch redirects', async () => {
    const { app, lines } = build();
    const redirecting = { fetch: async () => new Response(null, { status: 307, headers: { location: '/' } }) };
    const res = await app.fetch(get('/reader/42'), { ASSETS: redirecting });
    expect(res.status).toBe(502);
    expect(res.headers.get('location')).toBeNull();
    expect(lines.filter((l) => l.msg === 'edge.shell.redirect')).toEqual([
      { level: 'error', msg: 'edge.shell.redirect', fields: { status: 307, location: '/', path: '/reader/42' } },
    ]);
  });

  it('passes a 304 answer of the shell fetch on as it is', async () => {
    const { app, lines } = build();
    const notModified = { fetch: async () => new Response(null, { status: 304, headers: { etag: '"a"' } }) };
    const res = await app.fetch(get('/reader/42', { headers: { 'if-none-match': '"a"' } }), { ASSETS: notModified });
    expect(res.status).toBe(304);
    expect(lines.filter((l) => l.msg === 'edge.shell.redirect')).toEqual([]);
  });

  it('passes the 404 of the binding on for a missing hashed asset', async () => {
    const { app, origin } = build();
    const assets = assetsBinding();
    const res = await app.fetch(get('/assets/gone-abc.js'), { ASSETS: assets });
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('text/plain');
    expect(assets.seen).toEqual(['/assets/gone-abc.js']);
    expect(origin).toEqual([]);
  });

  it('serves a present file from the binding as it is', async () => {
    const { app } = build();
    const res = await app.fetch(get('/assets/app-abc.js'), { ASSETS: assetsBinding() });
    expect([res.status, await res.text()]).toEqual([200, CHUNK]);
  });

  it('sends a path under an exclude prefix to the origin', async () => {
    const { app, origin } = build();
    const assets = assetsBinding();
    await app.fetch(get('/api/me'), { ASSETS: assets });
    await app.fetch(get('/api/file.json'), { ASSETS: assets });
    expect(origin).toEqual(['GET /api/me', 'GET /api/file.json']);
    expect(assets.seen).toEqual([]);
  });

  it('sends a method other than GET and HEAD to the origin', async () => {
    const { app, origin } = build();
    const assets = assetsBinding();
    await app.fetch(get('/reader/42', { method: 'POST', body: 'x' }), { ASSETS: assets });
    expect(origin).toEqual(['POST /reader/42']);
    expect(assets.seen).toEqual([]);
  });

  it('answers a HEAD request for a route from the shell', async () => {
    const { app } = build();
    const assets = assetsBinding();
    const res = await app.fetch(get('/reader/42', { method: 'HEAD' }), { ASSETS: assets });
    expect(res.status).toBe(200);
    expect(assets.seen).toEqual(['/']);
  });

  it('serves the shell for a dotted path under a routes prefix', async () => {
    const { app } = build({ shell: { routes: ['/v/'] } });
    const assets = assetsBinding();
    const res = await app.fetch(get('/v/1.2'), { ASSETS: assets });
    expect([res.status, await res.text()]).toEqual([200, INDEX]);
    expect(assets.seen).toEqual(['/']);
  });

  it('reads the binding name and the exclude prefixes from the options', async () => {
    const { app, origin } = build({ shell: { binding: 'STATIC', exclude: ['/rpc/'] } });
    const assets = assetsBinding();
    await app.fetch(get('/api/me'), { STATIC: assets });
    await app.fetch(get('/rpc/call'), { STATIC: assets });
    expect(assets.seen).toEqual(['/']);
    expect(origin).toEqual(['GET /rpc/call']);
  });

  it('gives the shell fetch the headers of the request', async () => {
    const { app } = build();
    const seen: (string | null)[] = [];
    const binding = { fetch: async (req: Request) => (seen.push(req.headers.get('accept-language')), new Response(INDEX, { headers: { 'content-type': 'text/html' } })) };
    await app.fetch(get('/reader/42', { headers: { 'accept-language': 'ru' } }), { ASSETS: binding });
    expect(seen).toEqual(['ru']);
  });

  it('runs head injection on the shell answer', async () => {
    const { app } = build({ segments, head: { origin: 'https://example.test', pages: { '/pricing': { 'en-US': { title: 'Pricing' } } } } });
    const res = await app.fetch(get('/en/pricing'), { ASSETS: assetsBinding() });
    expect(await res.text()).toContain('<title>Pricing</title>');
  });

  it('lets the crawler gate answer before the shell step', async () => {
    const { app } = build({ crawler: { gate: () => new Response('card') } });
    const assets = assetsBinding();
    const res = await app.fetch(get('/reader/42', { headers: { 'user-agent': 'Googlebot/2.1' } }), { ASSETS: assets });
    expect(await res.text()).toBe('card');
    expect(assets.seen).toEqual([]);
  });

  it('fails the request with edge.app.shell when the env has no binding', async () => {
    const { app, lines } = build({ shell: { binding: 'STATIC' } });
    const res = await app.fetch(get('/reader/42'), {});
    expect(res.status).toBe(500);
    const failed = lines.find((l) => l.msg === 'http.request.failed');
    expect(failed?.fields).toMatchObject({ code: 'edge.app.shell', error: 'edge.app.shell' });
    expect(JSON.stringify(failed)).not.toContain('STATIC');
    const step = shellStep({ binding: 'STATIC' }, recordingLogger([]));
    const ctx = { env: {} } as Parameters<typeof step>[0];
    await expect(step(ctx, async () => new Response())).rejects.toMatchObject({ code: 'edge.app.shell', context: { binding: 'STATIC' } });
  });

  it('fails the request with edge.app.shell when the runtime gives no env', async () => {
    const { app, lines } = build();
    const res = await app.fetch(get('/'));
    expect(res.status).toBe(500);
    expect(lines.find((l) => l.msg === 'http.request.failed')?.fields).toMatchObject({ code: 'edge.app.shell' });
  });
});

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildHonoApp, HTTP_MIDDLEWARE, type RequestContext, routes, staticFiles } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

let root: string;
let client: string;

beforeAll(async () => {
  root = await tmpDir();
  client = join(root, 'client');
  await mkdir(join(client, 'assets'), { recursive: true });
  await writeFile(join(client, 'assets', 'entry-a1b2.js'), 'console.log(1)');
  await writeFile(join(client, 'favicon.svg'), '<svg/>');
  await mkdir(join(client, '~partytown'), { recursive: true });
  await writeFile(join(client, '~partytown', 'partytown.js'), 'pt');
  await writeFile(join(client, '~partytown', 'partytown-sw.js'), 'sw');
  await writeFile(join(client, 'index.html'), '<!doctype html>');
  await writeFile(join(root, 'secret.txt'), 'secret');
});

const NEXT = new Response('next', { status: 299 });

/** Runs the middleware on one request. A request it does not answer gets status 299 from `next`. */
async function serve(path: string, method = 'GET', opts: Partial<Parameters<typeof staticFiles>[0]> = {}): Promise<Response> {
  const url = new URL(`http://app.test${path}`);
  const ctx = { req: new Request(url, { method }), url } as unknown as RequestContext;
  return staticFiles({ dir: client, ...opts })(ctx, async () => NEXT.clone());
}

describe('staticFiles', () => {
  it('serves a hashed asset with the one-year immutable cache', async () => {
    const res = await serve('/assets/entry-a1b2.js');
    expect([res.status, res.headers.get('cache-control'), res.headers.get('content-type'), await res.text()]).toEqual([
      200,
      'public, max-age=31536000, immutable',
      'text/javascript; charset=utf-8',
      'console.log(1)',
    ]);
  });

  it('serves another public file for five minutes', async () => {
    const res = await serve('/favicon.svg');
    expect([res.status, res.headers.get('cache-control'), res.headers.get('content-type')]).toEqual([200, 'public, max-age=300', 'image/svg+xml']);
  });

  it('serves a Partytown file with no-cache, so its service worker changes with a deploy', async () => {
    const res = await serve('/~partytown/partytown-sw.js');
    expect([res.status, res.headers.get('cache-control'), res.headers.get('content-type')]).toEqual([200, 'no-cache', 'text/javascript; charset=utf-8']);
  });

  it('serves a Partytown file under the mount prefix with no-cache', async () => {
    const res = await serve('/tg/~partytown/partytown.js', 'GET', { prefix: '/tg/' });
    expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-cache']);
  });

  it('takes the revalidate folders from the option', async () => {
    const [partytown, favicon] = await Promise.all([serve('/~partytown/partytown.js', 'GET', { revalidate: [] }), serve('/favicon.svg', 'GET', { revalidate: ['favicon'] })]);
    expect([partytown.headers.get('cache-control'), favicon.headers.get('cache-control')]).toEqual(['public, max-age=300', 'no-cache']);
  });

  it('refuses a path that leaves the folder', async () => {
    const statuses = await Promise.all(['/..%2fsecret.txt', '/assets/..%5c..%5csecret.txt', '/assets%2f..%2f..%2fsecret.txt'].map(async (p) => (await serve(p)).status));
    expect(statuses).toEqual([299, 299, 299]);
  });

  it('passes the document template, a folder and a missing file on', async () => {
    const statuses = await Promise.all(['/index.html', '/assets/', '/', '/nope.js'].map(async (p) => (await serve(p)).status));
    expect(statuses).toEqual([299, 299, 299, 299]);
  });

  it('answers HEAD with the headers and no body', async () => {
    const res = await serve('/assets/entry-a1b2.js', 'HEAD');
    expect([res.status, res.headers.get('content-length'), res.body]).toEqual([200, String('console.log(1)'.length), null]);
  });

  it('passes a POST on', async () => {
    expect((await serve('/favicon.svg', 'POST')).status).toBe(299);
  });

  it('serves under a prefix only', async () => {
    expect([(await serve('/tg/favicon.svg', 'GET', { prefix: '/tg' })).status, (await serve('/favicon.svg', 'GET', { prefix: '/tg/' })).status]).toEqual([200, 299]);
  });
});

describe('staticFiles file streams', () => {
  it('streams a large file in chunks with the length of the open file', async () => {
    const dir = join(root, 'large');
    const bytes = new Uint8Array(200 * 1024).fill(7);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'clip.mp4'), bytes);
    const res = await serve('/clip.mp4', 'GET', { dir });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const chunks: number[] = [];
    for (let part = await reader.read(); !part.done; part = await reader.read()) chunks.push(part.value.byteLength);
    expect([res.headers.get('content-length'), chunks.reduce((a, b) => a + b, 0), Math.max(...chunks) < bytes.byteLength]).toEqual([String(bytes.byteLength), bytes.byteLength, true]);
  });
});

describe('staticFiles with a fallback document', () => {
  const HTML = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };

  /** The server of a node app that serves the build of a client-rendered web app beside its own routes. */
  async function server(opts: Partial<Parameters<typeof staticFiles>[0]> = {}): Promise<ReturnType<typeof buildHonoApp>> {
    const app = await bootApp();
    app.instance(HTTP_MIDDLEWARE, [staticFiles({ dir: client, fallback: {}, ...opts })]);
    return buildHonoApp(app, [
      routes((r) => {
        r.get('/api/ping', () => 'pong');
        r.get('/auth/missing', () => new Response('gone', { status: 404 }));
      }),
    ]);
  }

  it('serves a public file and a hashed asset with their cache headers', async () => {
    const hono = await server();
    const [file, asset] = [await hono.request('/favicon.svg', { headers: HTML }), await hono.request('/assets/entry-a1b2.js')];
    expect([file.status, file.headers.get('cache-control'), asset.status, asset.headers.get('cache-control')]).toEqual([200, 'public, max-age=300', 200, 'public, max-age=31536000, immutable']);
  });

  it('answers a deep link and the root with the document and no store', async () => {
    const hono = await server();
    for (const path of ['/accounts/7', '/', '/index.html']) {
      const res = await hono.request(path, { headers: HTML });
      expect([path, res.status, res.headers.get('cache-control'), res.headers.get('content-type'), await res.text()]).toEqual([path, 200, 'no-store', 'text/html; charset=utf-8', '<!doctype html>']);
    }
  });

  it('keeps the 404 answer for a path under /api that no route owns', async () => {
    const hono = await server();
    const res = await hono.request('/api/nope', { headers: HTML });
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([404, 'http.not_found']);
  });

  it('keeps the answer of a route, a health probe and a route that answers 404', async () => {
    const hono = await server();
    const [ping, health, missing] = [await hono.request('/api/ping', { headers: HTML }), await hono.request('/health', { headers: HTML }), await hono.request('/auth/missing', { headers: HTML })];
    expect([await ping.text(), health.headers.get('content-type'), missing.status, await missing.text()]).toEqual(['pong', expect.stringContaining('application/json'), 404, 'gone']);
  });

  it('keeps the 404 answer for a request that does not accept HTML', async () => {
    const hono = await server();
    const statuses = [await hono.request('/assets/nope.js', { headers: { accept: '*/*' } }), await hono.request('/accounts/7'), await hono.request('/accounts/7', { method: 'POST', headers: HTML })].map((r) => r.status);
    expect(statuses).toEqual([404, 404, 404]);
  });

  it('keeps the 404 answer under a prefix of except and outside the mount prefix', async () => {
    const except = await server({ fallback: { except: ['/api', '/v1'] } });
    const mounted = await server({ prefix: '/console' });
    const statuses = [await except.request('/v1/items', { headers: HTML }), await mounted.request('/other', { headers: HTML }), await mounted.request('/console/users', { headers: HTML }), await mounted.request('/console', { headers: HTML })].map((r) => r.status);
    expect(statuses).toEqual([404, 404, 200, 200]);
  });

  it('answers HEAD for a deep link with the headers and no body', async () => {
    const res = await (await server()).request('/accounts/7', { method: 'HEAD', headers: HTML });
    expect([res.status, res.headers.get('cache-control'), res.headers.get('content-length'), await res.text()]).toEqual([200, 'no-store', String('<!doctype html>'.length), '']);
  });

  it('adds the headers of fallback.headers to the document answer only, and no-store stays', async () => {
    const seen: string[] = [];
    const headers = (html: string): Record<string, string> => {
      seen.push(html);
      return { 'Content-Security-Policy': "default-src 'self'", 'X-Frame-Options': 'DENY', 'Cache-Control': 'public, max-age=60', 'Content-Type': 'text/plain' };
    };
    const hono = await server({ fallback: { headers } });
    const [deep, head, file, asset, miss] = [
      await hono.request('/accounts/7', { headers: HTML }),
      await hono.request('/', { method: 'HEAD', headers: HTML }),
      await hono.request('/favicon.svg', { headers: HTML }),
      await hono.request('/assets/entry-a1b2.js'),
      await hono.request('/api/nope', { headers: HTML }),
    ];
    const facts = (res: Response): Array<string | null> => ['content-security-policy', 'x-frame-options', 'cache-control', 'content-type'].map((name) => res.headers.get(name));
    expect([deep.status, ...facts(deep), await deep.text()]).toEqual([200, "default-src 'self'", 'DENY', 'no-store', 'text/html; charset=utf-8', '<!doctype html>']);
    expect([head.status, ...facts(head), head.headers.get('content-length'), await head.text()]).toEqual([200, "default-src 'self'", 'DENY', 'no-store', 'text/html; charset=utf-8', String('<!doctype html>'.length), '']);
    // Another answer keeps the policy of config `http.securityHeaders`.
    const config = "frame-ancestors 'self'; object-src 'none'; base-uri 'self'";
    expect([file, asset, miss].map((res) => [res.status, res.headers.get('content-security-policy'), res.headers.get('x-frame-options')])).toEqual([
      [200, config, 'SAMEORIGIN'],
      [200, config, 'SAMEORIGIN'],
      [404, config, 'SAMEORIGIN'],
    ]);
    // The second answer reuses the headers of the first: the document did not change.
    expect(seen).toEqual(['<!doctype html>']);
  });

  it('runs fallback.headers again when the document changes', async () => {
    const dir = join(root, 'changing');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'index.html'), '<p>1</p>');
    const seen: string[] = [];
    const hono = await server({ dir, fallback: { headers: (html) => (seen.push(html), { 'x-length': String(html.length) }) } });
    await hono.request('/a', { headers: HTML });
    await writeFile(join(dir, 'index.html'), '<p>two</p>');
    const res = await hono.request('/b', { headers: HTML });
    expect([await res.text(), res.headers.get('x-length'), seen]).toEqual(['<p>two</p>', '10', ['<p>1</p>', '<p>two</p>']]);
  });

  it('keeps the 404 answer when the build holds no document, with fallback.headers too', async () => {
    const res = await (await server({ dir: join(root, 'no-build'), fallback: { headers: () => ({ 'x-document': 'yes' }) } })).request('/accounts/7', { headers: HTML });
    expect([res.status, res.headers.get('x-document')]).toEqual([404, null]);
  });

  it('keeps the 404 answer when the build holds no document', async () => {
    const res = await (await server({ dir: join(root, 'no-build') })).request('/accounts/7', { headers: HTML });
    expect(res.status).toBe(404);
  });
});

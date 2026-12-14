// Builds the fixture edge app for each compute target, imports the bundle, and sends requests to it
// through the entry of that target.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Stamp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildEdgeApp, EDGE_TARGETS, type EdgeTarget } from '../../../src/index.mts';
import { EDGE_STAMP_KEY, RELEASE_HEADER, signUrl, type WorkerModule } from '../../../src/app/index.mts';
import { WORKER_APP_SEEN } from '../../support/app/worker-app.mts';
import { APP_DIR } from '../../support/providers.mts';

const ENTRY = join(APP_DIR, 'edge-app.mts');
const KEY = 'test-signing-key-0123456789abcdef0123';
const g = globalThis as Record<string, unknown>;

type Send = (req: Request) => Promise<Response>;

interface FetchEvent {
  request: Request;
  client: { address: string };
  respondWith(res: Response | Promise<Response>): void;
}

/** Imports a bundle and gives a function that sends one request through the entry of its target. */
async function load(target: EdgeTarget, file: string): Promise<Send> {
  const href = `${pathToFileURL(file).href}?t=${Date.now()}`;
  if (target === 'workers') {
    const mod = (await import(href)) as { default: { fetch(req: Request, env: unknown): Promise<Response> } };
    return (req) => mod.default.fetch(req, {});
  }
  if (target === 'fastly') {
    let listener: ((evt: FetchEvent) => void) | undefined;
    g.addEventListener = (type: string, fn: (evt: FetchEvent) => void) => {
      if (type === 'fetch') listener = fn;
    };
    await import(href);
    const fn = listener;
    if (fn === undefined) throw new Error('the fastly bundle registered no fetch listener');
    return (request) =>
      new Promise((resolve, reject) => {
        fn({ request, client: { address: '198.51.100.7' }, respondWith: (res) => void Promise.resolve(res).then(resolve, reject) });
      });
  }
  let handler: ((req: Request) => Promise<Response>) | undefined;
  g.Bunny = { v1: { serve: (fn: (req: Request) => Promise<Response>) => (handler = fn) } };
  await import(href);
  const fn = handler;
  if (fn === undefined) throw new Error('the bunny bundle called no Bunny.v1.serve');
  return fn;
}

afterEach(() => {
  delete g.addEventListener;
  delete g.Bunny;
  delete (globalThis as Record<symbol, unknown>)[Symbol.for(EDGE_STAMP_KEY)];
});

for (const target of EDGE_TARGETS) {
  describe(`the edge app built for ${target}`, () => {
    let send: Send;
    let file: string;

    beforeAll(async () => {
      file = join(mkdtempSync(join(tmpdir(), `lw-edge-${target}-`)), `${target}.mjs`);
      const out = await buildEdgeApp({ entry: ENTRY, target, outfile: file });
      if (out.bytes <= 1000) throw new Error(`the ${target} bundle has only ${out.bytes} bytes`);
      send = await load(target, file);
    });

    it('is one ES module with no import and no Node built-in', () => {
      const code = readFileSync(file, 'utf8');
      expect(code).not.toMatch(/^\s*import\s/m);
      expect(code).not.toMatch(/\brequire\(/);
      expect(code).not.toMatch(/from\s+["']node:/);
      expect(code).not.toContain('esbuild');
    });

    it('sends a locale segment in the wrong case, a legacy segment and a trailing slash to the canonical path with 301', async () => {
      for (const [from, to] of [
        ['/RU/pricing/', '/ru/pricing'],
        ['/zh/articles/1?x=1', '/zh-tw/articles/1?x=1'],
        ['/ru-ru', '/ru'],
        ['/en/', '/en'],
      ] as const) {
        const res = await send(new Request(`https://example.test${from}`));
        expect([from, res.status, res.headers.get('location')]).toEqual([from, 301, to]);
      }
    });

    it('injects canonical, hreflang, x-default, the language and the page meta into the HTML of the origin', async () => {
      const res = await send(new Request('https://example.test/ru/pricing'));
      expect(res.status).toBe(200);
      expect(res.headers.get('x-origin-path')).toBe('/ru/pricing');
      const html = await res.text();
      expect(html).toContain('<html lang="ru-RU" dir="ltr">');
      expect(html).toContain('<title>Цены</title>');
      expect(html).not.toContain('<title>Shell</title>');
      expect(html).toContain('<meta name="robots" content="noindex">');
      expect(html).toContain('<link rel="canonical" href="https://example.test/ru/pricing">');
      expect(html).toContain('<link rel="alternate" hreflang="zh-CN" href="https://example.test/zh-cn/pricing">');
      expect(html).toContain('<link rel="alternate" hreflang="x-default" href="https://example.test/en/pricing">');
      const ar = await (await send(new Request('https://example.test/ar'))).text();
      expect(ar).toContain('<html lang="ar-SA" dir="rtl">');
      expect(ar).toContain('<link rel="canonical" href="https://example.test/ar">');
    });

    it('answers robots.txt per tenant host', async () => {
      const admin = await send(new Request('https://admin.example.test/robots.txt'));
      expect(await admin.text()).toBe('User-agent: *\nDisallow: /\n');
      const site = await (await send(new Request('https://example.test/robots.txt'))).text();
      expect(site).toBe('User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: https://example.test/sitemap.xml\n');
    });

    it('refuses a protected path without a valid signature and passes a signed one', async () => {
      expect((await send(new Request('https://example.test/media/a.mp4'))).status).toBe(403);
      const exp = Math.floor(Date.now() / 1000) + 600;
      const signed = await signUrl('https://example.test/media/a.mp4', KEY, exp);
      const ok = await send(new Request(signed));
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe('media /media/a.mp4');
      const other = signed.replace('/media/a.mp4', '/media/b.mp4');
      expect((await send(new Request(other))).status).toBe(403);
      const expired = await signUrl('https://example.test/media/a.mp4', KEY, Math.floor(Date.now() / 1000) - 1);
      expect((await send(new Request(expired))).status).toBe(403);
    });

    it('gives a crawler request to the gate hook and a reader request to the origin', async () => {
      const bot = await send(new Request('https://example.test/en/articles/1', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' } }));
      expect(bot.headers.get('x-gate')).toBe('crawler');
      expect(await bot.text()).toBe('crawler card');
      const reader = await send(new Request('https://example.test/en/articles/1', { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0' } }));
      expect(reader.headers.get('x-origin-path')).toBe('/en/articles/1');
    });

    it('resizes through the image route and refuses a width outside the list', async () => {
      const res = await send(new Request('https://example.test/i/w320/articles/a/cover.jpg', { headers: { accept: 'image/webp,*/*' } }));
      expect(res.status).toBe(200);
      expect(res.headers.get('x-image-source')).toBe('resized');
      expect(await res.text()).toBe('image https://media.example.test/articles/a/cover.jpg?width=320&quality=80&format=webp');
      expect((await send(new Request('https://example.test/i/w999/a.jpg'))).status).toBe(404);
      expect((await send(new Request('https://example.test/i/w320/../secret'))).status).toBe(404);
    });
  });
}

describe('buildEdgeApp', () => {
  it('writes the stamp into the bundle, so every answer carries its release', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'lw-edge-stamp-')), 'workers.mjs');
    const stamp: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: null, builtAt: '2026-11-20T10:31:07Z' };
    await buildEdgeApp({ entry: ENTRY, target: 'workers', outfile: file, stamp });
    const send = await load('workers', file);
    const page = await send(new Request('https://example.test/ru/pricing'));
    expect(page.headers.get(RELEASE_HEADER)).toBe(stamp.release);
    expect((await send(new Request('https://example.test/robots.txt'))).headers.get(RELEASE_HEADER)).toBe(stamp.release);
  });

  it('refuses an unknown target', async () => {
    await expect(buildEdgeApp({ entry: ENTRY, target: 'lambda' as EdgeTarget, outfile: join(tmpdir(), 'x.mjs') })).rejects.toMatchObject({ code: 'edge.build.target' });
  });

  it('names the file and the error when the entry does not build', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-edge-bad-'));
    const err = await buildEdgeApp({ entry: join(dir, 'missing.mts'), target: 'workers', outfile: join(dir, 'out.mjs') }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'edge.build.failed' });
    expect((err as Error).message).toContain('missing.mts');
  });

  it('gives an app without Worker handlers no triggers', async () => {
    const dir = await tmpDir();
    const out = await buildEdgeApp({ entry: ENTRY, target: 'workers', outfile: join(dir, 'w.mjs') });
    expect(out.triggers).toEqual({ crons: [], email: false });
  });

  it('builds an app that cannot load in Node when it has no Worker handlers', async () => {
    const dir = await tmpDir();
    const out = await buildEdgeApp({ entry: join(APP_DIR, 'workers-only-app.mts'), target: 'workers', outfile: join(dir, 'w.mjs') });
    expect(out.triggers).toEqual({ crons: [], email: false });
    expect(readFileSync(out.outfile, 'utf8')).toContain('caches.default');
  });

  it('refuses an app with Worker handlers that cannot load in Node, naming the entry', async () => {
    const dir = await tmpDir();
    const err = await buildEdgeApp({ entry: join(APP_DIR, 'workers-only-worker-app.mts'), target: 'workers', outfile: join(dir, 'w.mjs') }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'edge.build.triggers', context: { entry: join(APP_DIR, 'workers-only-worker-app.mts') } });
  });
});

describe('the edge app with Worker handlers', () => {
  const WORKER_ENTRY = join(APP_DIR, 'worker-app.mts');

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[WORKER_APP_SEEN];
  });

  it('builds for workers with its triggers, and the bundle exports scheduled and email beside fetch', async () => {
    const dir = await tmpDir();
    const file = join(dir, 'workers.mjs');
    const out = await buildEdgeApp({ entry: WORKER_ENTRY, target: 'workers', outfile: file });
    expect(out.triggers).toEqual({ crons: ['*/5 * * * *'], email: true });
    const worker = (await import(`${pathToFileURL(file).href}?t=${Date.now()}`)) as { default: Required<WorkerModule> };
    expect((await worker.default.fetch(new Request('https://w.test/x'))).status).toBe(200);
    await worker.default.scheduled({ cron: '*/5 * * * *', scheduledTime: 0 }, { NAME: 'env-value' });
    const rejected: string[] = [];
    const message = { from: 'a@x.test', to: 'alerts@x.test', headers: new Headers(), raw: new Blob(['x']).stream(), rawSize: 1, setReject: (r: string) => rejected.push(r) };
    await worker.default.email(message);
    expect((globalThis as Record<string, unknown>)[WORKER_APP_SEEN]).toEqual([{ cron: '*/5 * * * *', env: 'env-value' }, { to: 'alerts@x.test' }]);
    expect(rejected).toEqual(['test reject']);
  });

  it('refuses to build an app with Worker handlers for fastly and bunny', async () => {
    const dir = await tmpDir();
    for (const target of ['fastly', 'bunny'] as const) {
      const err = await buildEdgeApp({ entry: WORKER_ENTRY, target, outfile: join(dir, `${target}.mjs`) }).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'edge.build.handlers', context: { target, parts: ['scheduled', 'email'] } });
    }
  });
});

import { CACHE } from '@launchwrighthq/cache';
import { buildHonoApp } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { type FakeStorageDriver, STORAGE } from '@launchwrighthq/storage';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { defineTemplate, type FakeRasterDriver, pngSize, RASTER, RENDERER, rendererRoutes, type Template } from '../../../src/index.mts';
import { bootRenderer, card } from '../../support/renderer.mts';

const KEY = 'k'.repeat(40);

async function setup(renderer: Record<string, unknown> = {}, templates: Template<any>[] = [card]) {
  const app = await bootRenderer({ baseUrl: 'https://example.com', signingKey: KEY, ...renderer });
  const r = app.get(RENDERER).register(...templates);
  const hono = buildHonoApp(app, [rendererRoutes()]);
  return { app, r, hono, storage: app.get(STORAGE).driver() as FakeStorageDriver };
}

const path = (url: string): string => new URL(url).pathname;

describe('url()', () => {
  it('gives an absolute URL with a 64 character hash and stores the props under it', async () => {
    const { r, storage } = await setup();
    const url = await r.url('og.card', { title: 'Hello' });
    const m = /^https:\/\/example\.com\/og\/og\.card\/([0-9a-f]{64})\.png$/.exec(url);
    expect(m).not.toBeNull();
    const stored = storage.objects.get(`renderer/og.card/props/${m?.[1]}.json`);
    expect(JSON.parse(stored?.bytes.toString('utf8') ?? '')).toEqual({ l: 'en', p: { color: '#123456', title: 'Hello' }, t: 'og.card', v: '1' });
  });

  it('gives one hash for equal props and another for another locale, version or signing key', async () => {
    const { r } = await setup();
    const a = await r.url('og.card', { title: 'A', color: '#000' });
    expect(await r.url('og.card', { color: '#000', title: 'A' })).toBe(a);
    expect(await r.url('og.card', { title: 'A', color: '#000' }, { locale: 'ru' })).not.toBe(a);
    const { r: unsigned } = await setup({ signingKey: undefined });
    expect(await unsigned.url('og.card', { title: 'A', color: '#000' })).not.toBe(a);
    const { r: v2 } = await setup({}, [defineTemplate({ ...card, version: 2 })]);
    expect(await v2.url('og.card', { title: 'A', color: '#000' })).not.toBe(a);
  });

  it('refuses bad props before it stores anything', async () => {
    const { r, storage } = await setup();
    await expect(r.url('og.card', { title: 42 })).rejects.toThrow(expect.objectContaining({ code: 'renderer.props.invalid' }));
    expect(storage.objects.size).toBe(0);
  });

  it('gives a path without baseUrl and the extension of the format', async () => {
    const app = await bootRenderer();
    const r = app.get(RENDERER).register(card);
    expect(await r.url('og.card', { title: 'A' }, { format: 'jpeg' })).toMatch(/^\/og\/og\.card\/[0-9a-f]{64}\.jpg$/);
  });
});

describe('GET /og/:template/:hash.:ext', () => {
  it('renders on the first request and serves from storage after, with immutable cache headers', async () => {
    const { r, hono, storage } = await setup();
    const url = await r.url('og.card', { title: 'Hello' });
    const first = await hono.request(path(url));
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('image/png');
    expect(first.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(first.headers.get('x-content-type-options')).toBe('nosniff');
    expect(pngSize(new Uint8Array(await first.arrayBuffer()))).toEqual({ width: 1200, height: 630 });
    const images = [...storage.objects.keys()].filter((k) => k.endsWith('.png'));
    expect(images).toHaveLength(1);
    const second = await hono.request(path(url));
    expect(second.status).toBe(200);
    expect(pngSize(new Uint8Array(await second.arrayBuffer()))).toEqual({ width: 1200, height: 630 });
    const etag = second.headers.get('etag') as string;
    const cached = await hono.request(path(url), { headers: { 'if-none-match': etag } });
    expect(cached.status).toBe(304);
  });

  it('serves the same props as JPEG and WebP by extension', async () => {
    const { r, hono } = await setup();
    const url = path(await r.url('og.card', { title: 'Hello' }));
    for (const [ext, format] of [['jpg', 'jpeg'], ['jpeg', 'jpeg'], ['webp', 'webp']] as const) {
      const res = await hono.request(url.replace(/\.png$/, `.${ext}`));
      expect(res.status).toBe(200);
      expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).format).toBe(format);
    }
  });

  it('serves an image after the cache lost the props record', async () => {
    const { app, r, hono } = await setup();
    const url = path(await r.url('og.card', { title: 'Hello' }));
    await app.get(CACHE).delPrefix('renderer:');
    expect((await hono.request(url)).status).toBe(200);
  });

  describe('An unknown template or a bad payload gives 404 or 400, never 500', () => {
    it('gives 404 for an unknown template, also with a hash of another template', async () => {
      const { r, hono } = await setup();
      const url = path(await r.url('og.card', { title: 'A' }));
      for (const p of [url.replace('/og.card/', '/og.none/'), url.replace('/og.card/', '/constructor/'), url.replace('/og.card/', '/__proto__/')]) {
        const res = await hono.request(p);
        expect({ path: p, status: res.status }).toEqual({ path: p, status: 404 });
        expect(await res.json()).toEqual({ error: { code: 'renderer.og.not_found', message: 'No such image' } });
      }
    });

    it('gives 404 for a hash that url() did not store, and renders nothing', async () => {
      const { app, hono } = await setup({ raster: { default: 'fake' } });
      const res = await hono.request(`/og/og.card/${'a'.repeat(64)}.png`);
      expect(res.status).toBe(404);
      expect((app.get(RASTER).driver() as FakeRasterDriver).calls).toHaveLength(0);
    });

    it('gives 404 for a bad file name or extension', async () => {
      const { r, hono } = await setup();
      const url = path(await r.url('og.card', { title: 'A' }));
      const hash = /([0-9a-f]{64})/.exec(url)?.[1] as string;
      for (const file of [`${hash}.gif`, `${hash}.svg`, `${hash}.PNG`, `${hash}`, `${hash.slice(1)}.png`, `${hash.toUpperCase()}.png`, `${hash}.png.png`, '..%2F..%2Fx.png', `%00${hash}.png`]) {
        const res = await hono.request(`/og/og.card/${file}`);
        expect({ file, status: res.status }).toEqual({ file, status: 404 });
      }
    });

    it('gives 404 when the stored props were changed and no longer hash to the URL', async () => {
      const { r, storage } = await setup();
      const url = path(await r.url('og.card', { title: 'A' }));
      const hash = /([0-9a-f]{64})/.exec(url)?.[1] as string;
      const key = `renderer/og.card/props/${hash}.json`;
      await storage.put(key, JSON.stringify({ t: 'og.card', v: '1', l: 'en', p: { title: 'Tampered', color: '#123456' } }));
      // A new app with an empty cache reads the changed record from the same objects.
      const other = await setup();
      for (const [k, v] of storage.objects) other.storage.objects.set(k, v);
      expect((await other.hono.request(url)).status).toBe(404);
    });

    it('gives 404 for a stored record that is not JSON', async () => {
      const { r } = await setup();
      const url = path(await r.url('og.card', { title: 'A' }));
      const hash = /([0-9a-f]{64})/.exec(url)?.[1] as string;
      const other = await setup();
      await other.storage.put(`renderer/og.card/props/${hash}.json`, '{not json');
      expect((await other.hono.request(url)).status).toBe(404);
    });

    it('gives 400 when the template schema refuses the stored props now', async () => {
      const { r, storage } = await setup();
      const url = path(await r.url('og.card', { title: 'A long title' }));
      // The next deploy has a stricter schema under the same id and version.
      const next = await setup({}, [defineTemplate({ ...card, schema: z.object({ title: z.string().max(3), color: z.string() }) })]);
      for (const [k, v] of storage.objects) next.storage.objects.set(k, v);
      const res = await next.hono.request(url);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('renderer.og.props');
    });

    it('gives 404 when the template of the hash is gone after a deploy', async () => {
      const { r, storage } = await setup();
      const url = path(await r.url('og.card', { title: 'A' }));
      const next = await setup({}, []);
      for (const [k, v] of storage.objects) next.storage.objects.set(k, v);
      expect((await next.hono.request(url)).status).toBe(404);
    });

    it('gives 404 for an unknown hash on an app without a signing key too', async () => {
      const { hono } = await setup({ signingKey: undefined });
      expect((await hono.request(`/og/og.card/${'0'.repeat(64)}.webp`)).status).toBe(404);
    });
  });
});

/** A 2048 square SVG under a wide blur: the render takes far longer than one health answer. */
const heavy = defineTemplate({
  id: 'og.heavy',
  size: { width: 2048, height: 2048 },
  schema: z.object({ seed: z.number().int() }),
  render: (p) => {
    const shapes = Array.from({ length: 120 }, (_, i) => `<circle cx="${(i * 97 + p.seed) % 2048}" cy="${(i * 61) % 2048}" r="${80 + (i % 40)}" fill="#${(i * 40503).toString(16).slice(-6).padStart(6, '0')}"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048"><defs><filter id="b"><feGaussianBlur stdDeviation="40"/></filter></defs><g filter="url(#b)">${shapes}</g></svg>`;
  },
});

describe('GET /og during a large render', () => {
  it('answers GET /health in under 50 ms while the render runs', async () => {
    const { r, hono } = await setup({}, [heavy]);
    const url = path(await r.url('og.heavy', { seed: 7 }));
    let rendered = false;
    const render = Promise.resolve(hono.request(url)).then((res) => {
      rendered = true;
      return res;
    });
    // One turn of the event loop lets the og request reach the rasterizer first.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const started = performance.now();
    const health = await hono.request('/health');
    const elapsed = performance.now() - started;
    const healthBeforeRender = !rendered;
    const res = await render;
    expect(health.status).toBe(200);
    expect(elapsed).toBeLessThan(50);
    expect(healthBeforeRender).toBe(true);
    expect(res.status).toBe(200);
  });
});

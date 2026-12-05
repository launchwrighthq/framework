import { buildHonoApp, HTTP_SIZING } from '@launchwrighthq/http';
import { FIXED_SIZING } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, z } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { defineConfigRegistry, DYNAMIC_CONFIG } from '../../../src/index.mts';
import { configRoutes } from '../../../src/public/index.mts';
import { createTestConfig } from '../../../src/testing/index.mts';
import { publicRegistry } from '../../support/public.mts';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function serve(): Promise<{ app: App; hono: ReturnType<typeof buildHonoApp>; config: Awaited<ReturnType<typeof createTestConfig>>['config'] }> {
  const t = await createTestConfig(publicRegistry);
  closers.push(t.close);
  const app = createApp({ providers: [], config: {}, logger: jsonLogger({ write: () => undefined }) });
  await app.boot();
  closers.push(() => app.shutdown());
  app.instance(DYNAMIC_CONFIG, t.config);
  app.instance(HTTP_SIZING, FIXED_SIZING);
  return { app, hono: buildHonoApp(app, [configRoutes]), config: t.config };
}

describe('GET /v1/config/public', () => {
  it('serves only the public keys with an ETag', async () => {
    const { hono } = await serve();
    const res = await hono.request('/v1/config/public');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ values: { 'site.title': 'Launch', 'site.signup_open': true } });
    expect(res.headers.get('etag')).toMatch(/^"[0-9a-f]{32}"$/);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it('answers 304 to a matching If-None-Match and 200 after a change', async () => {
    const { hono, config } = await serve();
    const etag = (await hono.request('/v1/config/public')).headers.get('etag') as string;
    const same = await hono.request('/v1/config/public', { headers: { 'if-none-match': etag } });
    expect(same.status).toBe(304);
    expect(await same.text()).toBe('');
    await config.set('site.signup_open', false, 'ann', 'pause sign-up');
    const changed = await hono.request('/v1/config/public', { headers: { 'if-none-match': etag } });
    expect(changed.status).toBe(200);
    expect(changed.headers.get('etag')).not.toBe(etag);
    expect(await changed.json()).toEqual({ values: { 'site.title': 'Launch', 'site.signup_open': false } });
  });
});

describe('defineConfigRegistry public keys', () => {
  it('refuses a key that is both secret and public', () => {
    expect(() => defineConfigRegistry(z.object({ a: z.object({ b: z.string().meta({ secret: true, public: true }) }) }), { a: { b: 'x' } })).toThrow(
      expect.objectContaining({ code: 'config.registry.public' }),
    );
  });
});

// The minimum version middleware with a reader in place of dynamic config.
import { buildHonoApp, HTTP_MIDDLEWARE, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CLIENT_HEADER, type ClientSurface } from '../../../src/index.mts';
import { MinVersions, minimumVersion } from '../../../src/services/server.mts';

const table = routes((r) => r.get('/ping', () => ({ ok: true })));

async function serve(minimums: Partial<Record<ClientSurface, string>>) {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger: jsonLogger({ write: () => undefined }) });
  app.instance(HTTP_MIDDLEWARE, [minimumVersion((surface) => minimums[surface])]);
  await app.boot();
  return buildHonoApp(app, [table]);
}

const status = async (hono: Awaited<ReturnType<typeof serve>>, header?: string): Promise<number> =>
  (await hono.request('/ping', header === undefined ? {} : { headers: { [CLIENT_HEADER]: header } })).status;

describe('minimumVersion', () => {
  it('refuses a client below the minimum of its surface with 426', async () => {
    const hono = await serve({ cli: '2.0.0-rc.1' });
    const res = await hono.request('/ping', { headers: { [CLIENT_HEADER]: 'cli/1.9.0/dev' } });
    expect(res.status).toBe(426);
    expect(await res.json()).toMatchObject({ error: { code: 'client.outdated', minVersion: '2.0.0-rc.1' } });
    expect(await status(hono, 'cli/2.0.0-rc.1/dev')).toBe(200);
  });

  it('passes no header, a malformed header and a surface with no minimum', async () => {
    const hono = await serve({ ios: '1.5.0' });
    expect(await status(hono)).toBe(200);
    expect(await status(hono, 'ios/1.4')).toBe(200);
    expect(await status(hono, 'browser/1.0.0/dev')).toBe(200);
    expect(await status(hono, 'android/0.1.0/dev')).toBe(200);
  });
});

describe('MinVersions', () => {
  it('gives no minimum until boot sets a reader', () => {
    const minimums = new MinVersions();
    expect(minimums.read('ios')).toBeUndefined();
    minimums.use((surface) => (surface === 'ios' ? '1.5.0' : null));
    expect([minimums.read('ios'), minimums.read('cli')]).toEqual(['1.5.0', undefined]);
  });
});

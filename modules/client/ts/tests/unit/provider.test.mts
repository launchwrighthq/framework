// The client provider: config section `client`, CLIENT_SETTINGS, and the minimum client version.
import { CONFIG_REGISTRY, defineConfigRegistry, DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { createTestConfig } from '@launchwrighthq/config/testing';
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { BootError, createApp, jsonLogger, LaunchwrightError, provider, type Provider, type Stamp, type Token, z } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIENT_HEADER, CLIENT_SETTINGS, CLIENT_SETTINGS_PARTS, type ClientSettingsPart } from '../../src/index.mts';
import { clientProvider, clientRegistrySchema } from '../../src/services/server.mts';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';

const quiet = jsonLogger({ write: () => undefined });
const table = routes((r) => r.get('/ping', () => ({ ok: true })));
const STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: null, builtAt: '2026-11-15T10:00:00.000Z' };

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

// The default web app of these tests has no server bundle, so its SSR binding is skipped.
function withoutBundle(config: Record<string, unknown>): Record<string, unknown> {
  return { ...config, client: { ssr: { missingBundle: 'skip' }, ...(config.client as object | undefined) } };
}

async function boot(config: Record<string, unknown>, extra: Provider[] = []) {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider, clientProvider, ...extra], config: withoutBundle(config), logger: quiet });
  await app.boot();
  return app;
}

function partProvider(key: Token<readonly ClientSettingsPart[]>, parts: ClientSettingsPart[]): Provider {
  return provider({ name: 'parts', register: (app) => app.instance(key, parts) });
}

describe('clientProvider', () => {
  it('binds the default settings with the release id of the stamp', async () => {
    const app = await boot({ stamp: STAMP });
    expect(app.get(CLIENT_SETTINGS)).toEqual({
      release: STAMP.release,
      telegramAuthPath: '/auth/telegram/initdata',
      claimParam: 'lw_claim',
      pushCooloffMs: 1_209_600_000,
      continuationRouteMax: 512,
      staleSettledMs: 15_000,
    });
  });

  it('binds the public settings of the client section', async () => {
    const app = await boot({
      stamp: STAMP,
      client: {
        push: { subscribePath: '/notify/push', vapidPublicKey: 'BEl6-key_1', cooloffMs: 60_000 },
        pwa: { claimPath: '/auth/claim', claimParam: 'claim' },
        deepLinks: { routeMax: 128 },
        staleBundle: { settledMs: 5_000 },
      },
    });
    expect(app.get(CLIENT_SETTINGS)).toEqual({
      release: STAMP.release,
      telegramAuthPath: '/auth/telegram/initdata',
      pushSubscribePath: '/notify/push',
      vapidPublicKey: 'BEl6-key_1',
      claimPath: '/auth/claim',
      claimParam: 'claim',
      pushCooloffMs: 60_000,
      continuationRouteMax: 128,
      staleSettledMs: 5_000,
    });
  });

  it('puts the settings parts of other providers into the settings', async () => {
    // The part provider registers after client, so the parts reach the settings at boot.
    const parts = partProvider(CLIENT_SETTINGS_PARTS, [{ name: 'ga4', value: { mode: 'hybrid' } }, { name: 'chat', value: 1 }]);
    const app = await boot({ stamp: STAMP }, [parts]);
    expect(app.get(CLIENT_SETTINGS).parts).toEqual({ ga4: { mode: 'hybrid' }, chat: 1 });
  });

  it('takes parts that a package binds with the global symbol key', async () => {
    // A package that cannot depend on client builds the token from the global symbol.
    const foreign: Token<readonly ClientSettingsPart[]> = { key: Symbol.for('launchwright.client.settingsParts'), name: 'client.settingsParts' };
    const app = await boot({ stamp: STAMP }, [partProvider(foreign, [{ name: 'ga4', value: { mode: 'server' } }])]);
    expect(app.get(CLIENT_SETTINGS).parts).toEqual({ ga4: { mode: 'server' } });
  });

  it('refuses a settings part name that two providers add', async () => {
    const parts = partProvider(CLIENT_SETTINGS_PARTS, [{ name: 'ga4', value: 1 }, { name: 'ga4', value: 2 }]);
    const err = await boot({ stamp: STAMP }, [parts]).catch((e: unknown) => e);
    expect(((err as Error).cause as LaunchwrightError).code).toBe('client.settings.part');
  });

  it('refuses client.release with a message that names the stamp', async () => {
    const err = await boot({ client: { release: '2026.11.11-1' } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as Error).message).toContain('client.release');
    expect((err as Error).message).toContain('config section stamp (LW_RELEASE)');
  });

  it('fails boot with BootError that names a bad key', async () => {
    const err = await boot({ client: { telegram: { authPath: 'auth/telegram' } } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as Error).message).toContain('client.telegram.authPath');
    const unknown = await boot({ client: { relase: 'x' } }).catch((e: unknown) => e);
    expect(unknown).toBeInstanceOf(BootError);
    expect((unknown as Error).message).toContain('relase');
  });

  it('stops the boot when the default web app has no server bundle', async () => {
    const app = createApp({ providers: [httpProvider, fixedSizingProvider, clientProvider], config: { stamp: STAMP }, logger: quiet });
    const err = await app.boot().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).cause).toMatchObject({ code: 'client.ssr.bundle_missing', message: expect.stringContaining('dist/client/server/entry-server.mjs') });
  });

  it('answers 426 client.outdated below client.min_version of dynamic config', async () => {
    const registry = defineConfigRegistry(z.object({ client: clientRegistrySchema }));
    const dynamic = await createTestConfig(registry);
    closers.push(dynamic.close);
    await dynamic.config.set('client.min_version.ios', '1.5.0', 'test', 'spec 3.3 minimum version');
    const app = createApp({ providers: [httpProvider, fixedSizingProvider, clientProvider], config: withoutBundle({}), logger: quiet });
    app.instance(CONFIG_REGISTRY, registry);
    app.instance(DYNAMIC_CONFIG, dynamic.config);
    await app.boot();
    const hono = buildHonoApp(app, [table]);

    const old = await hono.request('/ping', { headers: { [CLIENT_HEADER]: 'ios/1.4.0/1842-a1b2c3d' } });
    expect(old.status).toBe(426);
    expect(await old.json()).toEqual({ error: { code: 'client.outdated', message: expect.stringContaining('1.5.0'), minVersion: '1.5.0' } });
    expect((await hono.request('/ping')).status).toBe(200);
    expect((await hono.request('/ping', { headers: { [CLIENT_HEADER]: 'ios/1.5.0/1843-b2c3d4e' } })).status).toBe(200);
    expect((await hono.request('/ping', { headers: { [CLIENT_HEADER]: 'android/1.0.0/dev' } })).status).toBe(200);
  });
});

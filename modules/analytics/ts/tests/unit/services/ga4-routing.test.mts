import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { BootError, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { analyticsProvider, checkGa4Routing, resolveVia } from '../../../src/index.mts';
import { Ga4Registry, ga4Events } from '../../../src/ga4/index.mts';

const silent = jsonLogger({ write: () => undefined });

function registryWith(...defs: Array<Parameters<Ga4Registry['register']>[0]>): Ga4Registry {
  const r = new Ga4Registry();
  for (const d of defs) r.register(d);
  return r;
}

describe('resolveVia', () => {
  it('takes the config entry, then the definition, then the mode default', () => {
    const def = { ...ga4Events.purchase, via: 'server' as const };
    expect(resolveVia({ mode: 'hybrid', events: { purchase: { via: 'client' } } }, 'purchase', def)).toBe('client');
    expect(resolveVia({ mode: 'hybrid', events: {} }, 'purchase', def)).toBe('server');
    expect(resolveVia({ mode: 'hybrid', events: {} }, 'login')).toBe('client');
    expect(resolveVia({ mode: 'server', events: {} }, 'login')).toBe('server');
  });
});

describe('checkGa4Routing', () => {
  it('refuses a server definition in client mode and names the event', () => {
    const registry = registryWith({ ...ga4Events.purchase, via: 'server' });
    let err: unknown;
    try {
      checkGa4Routing({ mode: 'client', events: {} }, registry);
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: 'analytics.ga4.via', context: { mode: 'client', events: ['purchase'] } });
  });

  it('accepts a server definition in hybrid and server modes', () => {
    const registry = registryWith({ ...ga4Events.purchase, via: 'server' });
    expect(() => checkGa4Routing({ mode: 'hybrid', events: {} }, registry)).not.toThrow();
    expect(() => checkGa4Routing({ mode: 'server', events: {} }, registry)).not.toThrow();
  });
});

describe('analyticsProvider GA4 routing at boot', () => {
  it('fails boot with analytics.ga4.via for a server event entry in client mode', async () => {
    const app = createApp({
      providers: [dbProvider, cacheProvider, analyticsProvider],
      config: { db: { driver: 'pglite' }, cache: { default: 'memory' }, analytics: { ga4: { mode: 'client', measurementId: 'G-ABC123XYZ9', events: { sign_up: { via: 'server' } } } } },
      env: 'local',
      logger: silent,
    });
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect(err).toMatchObject({ code: 'analytics.ga4.via' });
  });
});

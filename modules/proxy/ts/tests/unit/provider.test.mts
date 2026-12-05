import { CACHE, cacheProvider, MemoryCacheDriver } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { type App, BootError, createApp, jsonLogger, provider, type Provider } from '@launchwrighthq/kernel';
import { INTERVALS, queueProvider, RECONCILE_TASK } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { CacheBreakerStore, IpRoyalProxyProvider, MemoryBreakerStore, PROXY, proxyProvider, ProxyPool, WebshareProxyProvider } from '../../src/index.mts';
import { SEALED } from '../support/pool.mts';

const silent = jsonLogger({ write: () => undefined });
const BASE = { db: { driver: 'pglite' }, secrets: { default: 'fake', drivers: { fake: {} }, sealed: SEALED } };
const QUEUE = { default: 'fake', outbox: { relay: false, transport: false }, retention: { enabled: false }, metrics: { enabled: false } };
const GATEWAY = { ipr: { driver: 'iproyal', username: 'iproyal_user', password: 'ipr-secret-pass' } };

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

async function boot(proxy: Record<string, unknown>, opts: { providers?: Provider[]; config?: Record<string, unknown> } = {}): Promise<App> {
  const providers = opts.providers ?? [dbProvider, secretsProvider, proxyProvider];
  const app = createApp({ providers, config: { ...BASE, proxy, ...opts.config }, env: 'local', logger: silent });
  apps.push(app);
  await app.boot();
  return app;
}

async function bootError(proxy: Record<string, unknown>, opts: Parameters<typeof boot>[1] = {}): Promise<BootError> {
  const err = await boot(proxy, opts).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('proxyProvider', () => {
  it('binds PROXY as a pool with one driver per profile, two of them on one driver', async () => {
    const profiles = {
      webshare_dc: { driver: 'webshare', apiKey: 'k-0123456789' },
      webshare_re: { driver: 'webshare', apiKey: 'k-0123456789', planId: '10001' },
      ...GATEWAY,
    };
    const app = await boot({ profiles, tasks: { monitor: 'webshare_dc|webshare_re' } }, { providers: [dbProvider, secretsProvider, queueProvider, proxyProvider], config: { queue: QUEUE } });
    const pool = app.get(PROXY);
    expect(pool).toBeInstanceOf(ProxyPool);
    const built = pool.profiles.names().map((p) => [p, pool.profiles.get(p).constructor.name, pool.profiles.get(p).profile]);
    expect(built).toEqual([
      ['webshare_dc', WebshareProxyProvider.name, 'webshare_dc'],
      ['webshare_re', WebshareProxyProvider.name, 'webshare_re'],
      ['ipr', IpRoyalProxyProvider.name, 'ipr'],
    ]);
    // The queue module adds the reconcile interval of its effect ledger.
    expect(app.get(INTERVALS).names).toEqual([RECONCILE_TASK, 'proxy.sync']);
  });

  it('fails boot with a BootError that names a missing or unknown profile field', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ driver: 'webshare' }, 'proxy.profiles.p.apiKey'],
      [{ driver: 'dataimpulse', login: 'x' }, 'proxy.profiles.p.password'],
      [{ driver: 'iproyal', password: 'p' }, 'proxy.profiles.p.username'],
      [{ driver: 'mobile' }, 'proxy.profiles.p.url'],
      [{ driver: 'iproyal', username: 'u', password: 'p', bogus: 1 }, 'proxy.profiles.p.bogus'],
      [{ driver: 'ftp' }, 'proxy.profiles.p.driver'],
    ];
    for (const [profile, key] of cases) {
      const err = await bootError({ profiles: { p: profile } });
      expect({ key, named: err.context.key, inMessage: err.message.includes(key) }).toEqual({ key, named: key, inMessage: true });
    }
  });

  it('takes numeric strings for number fields, as env keys give them', async () => {
    const app = await boot({ profiles: { ipr: { ...GATEWAY.ipr, probeTimeoutMs: '2500', sessionTtlMinutes: '30' } }, tasks: { t: { chain: 'ipr', maxPerExit: '3' } }, cooldownMs: '500' });
    const pool = app.get(PROXY);
    const driver = pool.profiles.get('ipr') as IpRoyalProxyProvider;
    expect({ probe: driver.config.probeTimeoutMs, ttl: driver.config.sessionTtlMinutes, max: pool.route('t').maxPerExit, cooldown: pool.breaker.cooldownMs }).toEqual({
      probe: 2500,
      ttl: 30,
      max: 3,
      cooldown: 500,
    });
  });

  it('fails boot with key proxy.tasks.<task> for a chain that names an unknown profile', async () => {
    expect((await bootError({ profiles: GATEWAY, tasks: { monitor: 'ipr|gone' } })).context.key).toBe('proxy.tasks.monitor');
  });

  it('fails boot for the old keys default, order, drivers and bindings', async () => {
    const err = await bootError({ default: 'fake', drivers: { fake: {} } });
    expect(err).toMatchObject({ code: 'config.key.unknown', context: { module: 'proxy', key: 'proxy.default', unknown: ['proxy.default', 'proxy.drivers'] } });
    expect(err.message).toContain('other unknown keys: "proxy.drivers"');
  });

  it('fails boot with key proxy.sync when an inventory profile exists without the queue module', async () => {
    expect((await bootError({ profiles: { fake: { driver: 'fake' } } })).context.key).toBe('proxy.sync');
  });

  it('fails boot naming the proxy module without the db or the secrets module', async () => {
    for (const providers of [[secretsProvider, proxyProvider], [dbProvider, proxyProvider]]) {
      const err = await bootError({ profiles: GATEWAY }, { providers });
      expect({ code: err.code, module: err.context.module }).toEqual({ code: 'kernel.provider.missing', module: 'proxy' });
    }
  });

  it('fails boot with key secrets.sealed.key without a sealed box key', async () => {
    const err = await bootError({ profiles: GATEWAY }, { config: { secrets: { default: 'fake', drivers: { fake: {} } } } });
    expect(err.context).toMatchObject({ module: 'proxy', key: 'secrets.sealed.key' });
  });

  it('refuses the fake driver in a deployed environment', async () => {
    const app = createApp({
      providers: [dbProvider, secretsProvider, queueProvider, proxyProvider],
      config: {
        ...BASE,
        kernel: { deployedEnvs: ['production'], allowLocalDrivers: ['secrets.fake', 'queue.fake'] },
        queue: QUEUE,
        proxy: { profiles: { fake: { driver: 'fake' } } },
      },
      env: 'production',
      logger: silent,
    });
    apps.push(app);
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((err as BootError).context).toMatchObject({ module: 'proxy', key: 'proxy.profiles.fake.driver' });
  });

  it('fails boot with kernel.driver.local for the breaker in memory in a deployed env without a cache', async () => {
    const deployed = (allow: string[]) => {
      const app = createApp({
        providers: [dbProvider, secretsProvider, proxyProvider],
        config: { ...BASE, kernel: { deployedEnvs: ['production'], allowLocalDrivers: ['secrets.fake', ...allow] }, proxy: { profiles: GATEWAY } },
        env: 'production',
        logger: silent,
      });
      apps.push(app);
      return app;
    };
    await expect(deployed([]).boot()).rejects.toMatchObject({ code: 'kernel.driver.local', context: { module: 'proxy', key: 'cache.default', envFile: '.env.production' } });
    await deployed(['proxy.breaker.memory']).boot();
  });
});

describe('the circuit breaker on the cache module', () => {
  it('shares one breaker state between two apps on one cache', async () => {
    const shared = new MemoryCacheDriver();
    // Both apps build their `memory` cache driver on one instance, as two processes on one Redis do.
    const onShared = provider({
      name: 'shared-cache',
      requires: ['cache'],
      register: () => undefined,
      boot: (app) => void app.get(CACHE).extend('memory', () => shared),
    });
    const opts = { providers: [dbProvider, secretsProvider, cacheProvider, onShared, proxyProvider], config: { cache: { default: 'memory' } } };
    const one = await boot({ profiles: GATEWAY }, opts);
    const two = await boot({ profiles: GATEWAY }, opts);
    expect(one.get(PROXY).breaker.store).toBeInstanceOf(CacheBreakerStore);
    await one.get(PROXY).breaker.report('ipr', 'PROVIDER');
    expect(await two.get(PROXY).breaker.state('ipr')).toBe('open');
    expect(await shared.get('proxy:breaker:ipr')).toEqual({ openedAt: expect.any(Number) });
  });

  it('keeps the state in this process without the cache module', async () => {
    const app = await boot({ profiles: GATEWAY });
    expect(app.get(PROXY).breaker.store).toBeInstanceOf(MemoryBreakerStore);
  });

  it('keeps the state in this process when the cache keeps no values', async () => {
    const app = await boot({ profiles: GATEWAY }, { providers: [dbProvider, secretsProvider, cacheProvider, proxyProvider], config: { cache: { default: 'none' } } });
    expect(app.get(PROXY).breaker.store).toBeInstanceOf(MemoryBreakerStore);
  });
});

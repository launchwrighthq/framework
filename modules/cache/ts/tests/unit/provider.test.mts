import { BootError, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CACHE, cacheProvider } from '../../src/index.mts';

const quiet = jsonLogger({ write: () => undefined });

describe('cacheProvider', () => {
  it('binds CACHE with the memory driver by default', async () => {
    const app = createApp({ providers: [cacheProvider], config: {}, logger: quiet });
    await app.boot();
    const cache = app.get(CACHE);
    expect(cache.driver().name).toBe('memory');
    await cache.set('k', { v: 1 });
    expect(await cache.get('k')).toEqual({ v: 1 });
    await app.shutdown();
  });

  it('fails boot with BootError that names cache.drivers.redis.url when the url is missing', async () => {
    const app = createApp({
      providers: [cacheProvider],
      config: { cache: { default: 'redis', drivers: { redis: {} } } },
      env: 'production',
      logger: quiet,
    });
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).message).toContain('cache.drivers.redis.url');
    expect((err as BootError).message).toContain('.env.production');
    expect((err as BootError).context).toMatchObject({ module: 'cache', key: 'cache.drivers.redis.url' });
  });

  it('fails boot with BootError for an unknown driver', async () => {
    const app = createApp({ providers: [cacheProvider], config: { cache: { default: 'memcached' } }, logger: quiet });
    await expect(app.boot()).rejects.toThrow(/cache\.default/);
  });

  it('boots the redis driver with a url and opens no connection until the first command', async () => {
    const app = createApp({
      providers: [cacheProvider],
      config: { cache: { default: 'redis', drivers: { redis: { url: 'redis://127.0.0.1:1' } } } },
      logger: quiet,
    });
    await app.boot();
    expect(app.get(CACHE).driver().name).toBe('redis');
    await app.shutdown();
  });
});

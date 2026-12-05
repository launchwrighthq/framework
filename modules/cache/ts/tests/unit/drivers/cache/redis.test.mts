import { createServer } from 'node:net';
import { createContainer, jsonLogger, LOGGER } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CacheManager, RedisCacheDriver } from '../../../../src/index.mts';

/** A local port with no server on it: bind a port, then close the server. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no TCP address');
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return address.port;
}

describe('redis driver outage', () => {
  it('a refused connection throws cache.unavailable from the raw driver', async () => {
    const d = new RedisCacheDriver({ url: `redis://127.0.0.1:${await closedPort()}`, commandTimeoutMs: 300, connectTimeoutMs: 300 });
    try {
      await expect(d.get('k')).rejects.toMatchObject({ code: 'cache.unavailable' });
    } finally {
      await d.close();
    }
  });

  it('the manager serves misses within the command timeout and logs once', async () => {
    const lines: string[] = [];
    const c = createContainer();
    c.instance(LOGGER, jsonLogger({ write: (line) => lines.push(line) }));
    const url = `redis://127.0.0.1:${await closedPort()}`;
    const m = new CacheManager({ default: 'redis', drivers: { redis: { url, commandTimeoutMs: 300, connectTimeoutMs: 300 } } }, c);
    const started = Date.now();
    try {
      expect(await m.get('k')).toBeUndefined();
      await m.set('k', 1, 1_000);
      await m.del('k');
      await m.delPrefix('k');
      expect(await m.incr('k')).toBeNull();
      expect(await m.wrap('k', 1_000, () => 'fresh')).toBe('fresh');
    } finally {
      await m.close();
    }
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ level: 'warn', driver: 'redis', code: 'cache.unavailable' });
  });
});

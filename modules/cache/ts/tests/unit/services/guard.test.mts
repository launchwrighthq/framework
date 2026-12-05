import { BaseDriver, createContainer, jsonLogger, LaunchwrightError, LOGGER } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CACHE_SPEC_VERSION, type CacheDriver, CacheManager, FakeCacheDriver, GuardedCacheDriver } from '../../../src/index.mts';

function capture(): { log: ReturnType<typeof jsonLogger>; lines: Array<Record<string, unknown>> } {
  const lines: Array<Record<string, unknown>> = [];
  return { lines, log: jsonLogger({ write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) }) };
}

/** A driver whose every call throws a plain error, as a Redis client does when the server is gone. */
class ThrowingDriver extends BaseDriver implements CacheDriver {
  constructor() {
    super('throwing', CACHE_SPEC_VERSION, ['store', 'shared']);
  }
  private fail(): never {
    throw new Error('connect ECONNREFUSED 127.0.0.1:6379');
  }
  async get<T>(): Promise<T | undefined> {
    return this.fail();
  }
  async set(): Promise<void> {
    this.fail();
  }
  async del(): Promise<void> {
    this.fail();
  }
  async delPrefix(): Promise<void> {
    this.fail();
  }
  async incr(): Promise<number | null> {
    return this.fail();
  }
}

describe('outage', () => {
  it('a throwing driver gives a miss, resolves writes and returns null from incr', async () => {
    const { log, lines } = capture();
    const g = new GuardedCacheDriver(new ThrowingDriver(), { log });
    expect(await g.get('k')).toBeUndefined();
    await expect(g.set('k', 1)).resolves.toBeUndefined();
    await expect(g.del('k')).resolves.toBeUndefined();
    await expect(g.delPrefix('k')).resolves.toBeUndefined();
    expect(await g.incr('k')).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'warn',
      msg: 'cache unavailable, serving a miss',
      module: 'cache',
      driver: 'throwing',
      op: 'get',
      error: 'connect ECONNREFUSED 127.0.0.1:6379',
      skipped: 0,
    });
  });

  it('logs one warning per minute at most and counts the failures it skipped', async () => {
    const { log, lines } = capture();
    let now = 1_000_000;
    const fake = new FakeCacheDriver();
    fake.down = true;
    const g = new GuardedCacheDriver(fake, { log, now: () => now });
    for (let i = 0; i < 50; i += 1) await g.get(`k${i}`);
    now += 59_999;
    expect(await g.incr('n')).toBeNull();
    expect(lines).toHaveLength(1);
    now += 1;
    await g.set('k', 1);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ op: 'set', code: 'cache.unavailable', skipped: 50 });
  });

  it('does not log a key or a value', async () => {
    const { log, lines } = capture();
    const g = new GuardedCacheDriver(new ThrowingDriver(), { log });
    await g.set('user:42:email', 'person@example.com');
    const text = JSON.stringify(lines);
    expect(text).not.toContain('user:42');
    expect(text).not.toContain('person@example.com');
  });

  it('serves values again when the driver comes back', async () => {
    const { log } = capture();
    const fake = new FakeCacheDriver();
    const g = new GuardedCacheDriver(fake, { log });
    fake.down = true;
    await g.set('k', 'lost');
    fake.down = false;
    await g.set('k', 'kept');
    expect(await g.get('k')).toBe('kept');
  });

  it('still throws cache.invalid, which is a caller bug', async () => {
    const { log, lines } = capture();
    const g = new GuardedCacheDriver(new FakeCacheDriver(), { log });
    await expect(g.set('k', 10n)).rejects.toMatchObject({ code: 'cache.invalid' });
    await expect(g.set('k', 'v', -1)).rejects.toBeInstanceOf(LaunchwrightError);
    expect(lines).toHaveLength(0);
  });

  it('the manager guards every driver, and wrap still returns the value of fn', async () => {
    const { log, lines } = capture();
    const c = createContainer();
    c.instance(LOGGER, log);
    const m = new CacheManager({ default: 'down', drivers: {} }, c);
    m.extend('down', () => new ThrowingDriver());
    expect(await m.get('k')).toBeUndefined();
    expect(await m.incr('k')).toBeNull();
    expect(await m.wrap('k', 1_000, () => 'computed')).toBe('computed');
    expect(lines).toHaveLength(1);
  });

  it('warnIntervalMs in the config sets the interval', async () => {
    const { log, lines } = capture();
    let now = 0;
    const c = createContainer();
    c.instance(LOGGER, log);
    const m = new CacheManager({ default: 'down', drivers: {}, warnIntervalMs: 10 }, c, { now: () => now });
    m.extend('down', () => new ThrowingDriver());
    await m.get('a');
    now = 10;
    await m.get('b');
    expect(lines).toHaveLength(2);
  });
});

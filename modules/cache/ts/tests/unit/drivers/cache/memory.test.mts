import { describe, expect, it } from 'vitest';
import { MemoryCacheDriver } from '../../../../src/index.mts';

describe('memory driver', () => {
  it('removes the least recently used entry over maxEntries', async () => {
    const d = new MemoryCacheDriver({ maxEntries: 2 });
    await d.set('a', 1);
    await d.set('b', 2);
    await d.get('a');
    await d.set('c', 3);
    expect(await d.get('a')).toBe(1);
    expect(await d.get('b')).toBeUndefined();
    expect(await d.get('c')).toBe(3);
    expect(d.size).toBe(2);
  });

  it('expires entries by its clock', async () => {
    let now = 0;
    const d = new MemoryCacheDriver({}, () => now);
    await d.set('k', 'v', 100);
    now = 99;
    expect(await d.get('k')).toBe('v');
    now = 100;
    expect(await d.get('k')).toBeUndefined();
    expect(d.size).toBe(0);
  });

  it('incr on a value that is not an integer throws cache.command', async () => {
    const d = new MemoryCacheDriver();
    await d.set('k', 'text');
    await expect(d.incr('k')).rejects.toMatchObject({ code: 'cache.command' });
  });

  it('rejects a bad maxEntries', () => {
    expect(() => new MemoryCacheDriver({ maxEntries: 0 })).toThrow();
  });
});

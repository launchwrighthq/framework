import { MemoryCacheDriver, NoneCacheDriver } from '@launchwrighthq/cache';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Actor, CachePresence } from '../../../src/index.mts';
import { type Setup, setup, T1, T2 } from '../../support/setup.mts';

let s: Setup;
const ann: Actor = { userId: 'ann', tenantId: T1 };
const bob: Actor = { userId: 'bob', tenantId: T1 };
const eve: Actor = { userId: 'eve', tenantId: T2 };

beforeEach(async () => {
  s = await setup({ presence: { slotMs: 60_000, maxTtlMs: 300_000 } });
});
afterEach(async () => s.db.close());

describe('presence', () => {
  it('lists the actors of one tenant with their meta, newest beat first', async () => {
    const p = s.analytics.presence;
    expect(await p.beat(ann, { page: '/home' }, 60_000)).toBe(true);
    s.clock.now += 1_000;
    await p.beat(bob, { page: '/pay' }, 60_000);
    await p.beat(eve, {}, 60_000);
    const online = await p.online(T1);
    expect(online.map((e) => [e.actorId, e.meta])).toEqual([
      ['bob', { page: '/pay' }],
      ['ann', { page: '/home' }],
    ]);
    expect(online[0]?.expiresAt.getTime()).toBe(s.clock.now + 60_000);
    expect(await p.count(T2)).toBe(1);
  });

  it('drops an actor when the TTL of the last beat ends, and keeps one that beats again', async () => {
    const p = s.analytics.presence;
    await p.beat(ann, {}, 30_000);
    await p.beat(bob, {}, 30_000);
    s.clock.now += 25_000;
    await p.beat(bob, { again: true }, 30_000);
    s.clock.now += 10_000;
    expect((await p.online(T1)).map((e) => e.actorId)).toEqual(['bob']);
    s.clock.now += 30_000;
    expect(await p.online(T1)).toEqual([]);
  });

  it('finds an actor whose beat began in an earlier slot', async () => {
    const p = s.analytics.presence;
    await p.beat(ann, {}, 300_000);
    s.clock.now += 240_000;
    expect(await p.count(T1)).toBe(1);
    s.clock.now += 61_000;
    expect(await p.count(T1)).toBe(0);
  });

  it('adds an actor to a slot roster once, however often it beats', async () => {
    for (let i = 0; i < 5; i += 1) await s.analytics.presence.beat(ann, { i }, 60_000);
    expect(s.cache.calls.filter((c) => c.op === 'incr' && c.key.endsWith(':n'))).toHaveLength(1);
    expect((await s.analytics.presence.online(T1))[0]?.meta).toEqual({ i: 4 });
  });

  it('leave removes the actor at once', async () => {
    await s.analytics.presence.beat(ann, {}, 60_000);
    await s.analytics.presence.leave(ann);
    expect(await s.analytics.presence.online(T1)).toEqual([]);
  });

  it('refuses a TTL above maxTtlMs and a bad tenant', async () => {
    await expect(s.analytics.presence.beat(ann, {}, 300_001)).rejects.toMatchObject({ code: 'analytics.presence.ttl' });
    await expect(s.analytics.presence.beat(ann, {}, 0)).rejects.toMatchObject({ code: 'analytics.presence.ttl' });
    await expect(s.analytics.presence.online('nope')).rejects.toMatchObject({ code: 'db.tenant.invalid' });
  });

  it('gives false and an empty list on a cache that keeps nothing', async () => {
    const p = new CachePresence(new NoneCacheDriver(), { slotMs: 60_000, maxTtlMs: 300_000 });
    expect(await p.beat(ann)).toBe(false);
    expect(await p.online(T1)).toEqual([]);
  });

  it('lists the online actors on the memory driver', async () => {
    const p = new CachePresence(new MemoryCacheDriver({}), { slotMs: 60_000, maxTtlMs: 300_000 });
    await p.beat(ann, { x: 1 });
    expect((await p.online(T1)).map((e) => e.actorId)).toEqual(['ann']);
  });

  it('gives the actors of each slot since a time, oldest slot first', async () => {
    const p = new CachePresence(new MemoryCacheDriver({}), { slotMs: 60_000, maxTtlMs: 300_000, historyMs: 1_800_000, now: () => s.clock.now });
    const start = s.clock.now;
    await p.beat(ann);
    s.clock.now += 60_000;
    await p.beat(ann);
    await p.beat(bob);
    await p.beat(eve);
    s.clock.now += 20 * 60_000;
    const slots = await p.slots(T1, new Date(start));
    expect(slots).toHaveLength(22);
    expect(slots[0]?.start.getTime()).toBe(Math.floor(start / 60_000) * 60_000);
    expect(slots[0]?.actorIds).toEqual(['ann']);
    expect([...(slots[1]?.actorIds ?? [])].sort()).toEqual(['ann', 'bob']);
    expect(slots.slice(2).every((slot) => slot.actorIds.length === 0)).toBe(true);
  });

  it('reads no slot older than the history', async () => {
    const p = new CachePresence(new MemoryCacheDriver({}), { slotMs: 60_000, maxTtlMs: 300_000, historyMs: 600_000, now: () => s.clock.now });
    const start = s.clock.now;
    s.clock.now += 3_600_000;
    const slots = await p.slots(T1, new Date(start));
    expect(slots[0]?.start.getTime()).toBe(Math.floor((s.clock.now - 600_000) / 60_000) * 60_000);
  });
});

import { FakeCacheDriver } from '@launchwrighthq/cache';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { firstSession, Ga4Sessions, SESSION_COUNT_TTL_MS, SESSION_IDLE_MS } from '../../../src/index.mts';

function sessions() {
  const clock = fakeClock('2026-12-07T10:00:00Z');
  const cache = new FakeCacheDriver({ now: () => clock.now() });
  return { clock, cache, s: new Ga4Sessions(cache, () => clock.now()) };
}

describe('Ga4Sessions', () => {
  it('starts session 1 with its start in Unix seconds', async () => {
    const { s, clock } = sessions();
    expect(await s.touch('111.222')).toEqual({ id: Math.floor(clock.now() / 1000), number: 1 });
  });

  it('keeps the session while events come within 30 minutes', async () => {
    const { s, clock } = sessions();
    const first = await s.touch('111.222');
    await clock.advance(SESSION_IDLE_MS - 1_000);
    await s.touch('111.222');
    await clock.advance(SESSION_IDLE_MS - 1_000);
    expect(await s.touch('111.222')).toEqual(first);
  });

  it('starts the next session number after 30 idle minutes', async () => {
    const { s, clock } = sessions();
    await s.touch('111.222');
    await clock.advance(SESSION_IDLE_MS + 1_000);
    expect(await s.touch('111.222')).toEqual({ id: Math.floor(clock.now() / 1000), number: 2 });
  });

  it('starts one session when two replicas get the first events of a client at once', async () => {
    const { cache, clock } = sessions();
    const replica = (): Ga4Sessions => new Ga4Sessions(cache, () => clock.now(), (ms) => clock.sleep(ms));
    const both = Promise.all([replica().touch('111.222'), replica().touch('111.222')]);
    await clock.advance(1_000);
    const [a, b] = await both;
    expect([a, b, await cache.get('analytics:ga4:sessions:111.222')]).toEqual([a, a, 1]);
  });

  it('keeps the session count for 30 days after the last session start', async () => {
    const { s, clock, cache } = sessions();
    await s.touch('111.222');
    await clock.advance(SESSION_COUNT_TTL_MS - 1_000);
    expect(await s.touch('111.222')).toMatchObject({ number: 2 });
    await clock.advance(SESSION_COUNT_TTL_MS + 1_000);
    expect([await s.touch('111.222'), await cache.get('analytics:ga4:sessions:111.222')]).toEqual([expect.objectContaining({ number: 1 }), 1]);
  });

  it('continues the first session of a new client id at the second of the id', async () => {
    const { s, clock } = sessions();
    const nowS = Math.floor(clock.now() / 1000);
    const minted = `1234567890.${nowS}`;
    expect(firstSession(minted, clock.now())).toEqual({ id: nowS, number: 1 });
    await clock.advance(60_000);
    expect(await s.touch(minted)).toEqual({ id: nowS, number: 1 });
  });

  it('numbers the next session 2 when the first session of a new client id ended with no cache write', async () => {
    const { s, clock } = sessions();
    const minted = `1234567890.${Math.floor(clock.now() / 1000)}`;
    await clock.advance(SESSION_IDLE_MS + 1_000);
    expect(await s.touch(minted)).toEqual({ id: Math.floor(clock.now() / 1000), number: 2 });
  });

  it('shares one session between two instances on one cache', async () => {
    const { cache, clock } = sessions();
    // Two replicas hold their own Ga4Sessions and read the same cache.
    const a = await new Ga4Sessions(cache, () => clock.now()).touch('111.222');
    expect(await new Ga4Sessions(cache, () => clock.now()).touch('111.222')).toEqual(a);
  });
});

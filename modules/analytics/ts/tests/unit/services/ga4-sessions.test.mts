import { FakeCacheDriver } from '@launchwrighthq/cache';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { Ga4Sessions, SESSION_IDLE_MS } from '../../../src/index.mts';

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

  it('shares one session between two instances on one cache', async () => {
    const { cache, clock } = sessions();
    // Two replicas hold their own Ga4Sessions and read the same cache.
    const a = await new Ga4Sessions(cache, () => clock.now()).touch('111.222');
    expect(await new Ga4Sessions(cache, () => clock.now()).touch('111.222')).toEqual(a);
  });
});

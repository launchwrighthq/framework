import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SnapshotStore } from '../../../src/index.mts';
import { type Setup, setup } from '../../support/setup.mts';

let s: Setup;
let clock: FakeClock;
let store: SnapshotStore;
let computes: string[];

beforeEach(async () => {
  s = await setup();
  clock = fakeClock('2026-11-11T10:00:00Z');
  store = new SnapshotStore(s.db, clock);
  computes = [];
});
afterEach(async () => {
  await s.db.close();
});

function top(fail: string[] = []) {
  return store.register({
    key: 'top.pages',
    ranges: ['today', 'week'] as const,
    everyMs: 60_000,
    everyMsFor: (range) => (range === 'week' ? 600_000 : 60_000),
    async compute(range, now) {
      computes.push(`${range}@${now.toISOString()}`);
      if (fail.includes(range)) throw new Error(`no ${range}`);
      return { range, at: now };
    },
  });
}

describe('SnapshotStore', () => {
  it('computes and stores a value on the first get and serves it until three cadences pass', async () => {
    top();
    const first = await store.get('top.pages', 'today');
    expect(first.value).toEqual({ range: 'today', at: '2026-11-11T10:00:00.000Z' });
    await clock.advance(120_000);
    expect((await store.get('top.pages', 'today')).computedAt).toEqual(first.computedAt);
    await clock.advance(61_000);
    expect(await store.read('top.pages', 'today')).toBeNull();
  });

  it('refreshes only the due ranges, oldest first, and names each failure after the others ran', async () => {
    top(['week']);
    await expect(store.refresh()).rejects.toMatchObject({ code: 'analytics.snapshot.failed', context: { failed: ['top.pages week'] } });
    expect(computes).toEqual(['today@2026-11-11T10:00:00.000Z', 'week@2026-11-11T10:00:00.000Z']);
    await clock.advance(60_000);
    computes.length = 0;
    await expect(store.refresh()).rejects.toMatchObject({ code: 'analytics.snapshot.failed' });
    expect(computes).toEqual(['week@2026-11-11T10:01:00.000Z', 'today@2026-11-11T10:01:00.000Z']);
  });

  it('refuses a second snapshot of one key and a read of an unknown key', async () => {
    top();
    expect(() => top()).toThrow(expect.objectContaining({ code: 'analytics.snapshot.duplicate' }));
    await expect(store.read('none', 'today')).rejects.toMatchObject({ code: 'analytics.snapshot.unknown' });
  });
});

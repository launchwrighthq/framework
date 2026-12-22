import { describe, expect, it } from 'vitest';
import { type Candidate, chooseAccount, dayOf, gapWaitMs, readyAt, readyFor } from '../../../src/services/day.mts';

const LIMITS = { lookupsPerDay: 150, callsPerDay: 400, gapSeconds: 20, firstDayShare: 0.25 };
const NOW = new Date('2026-03-10T12:00:00.000Z');

const account = (more: Record<string, unknown> = {}): Candidate<Parameters<typeof readyAt>[0] & { id: string }> => ({
  id: 'x',
  usageDay: null,
  lookupsToday: 0,
  callsToday: 0,
  lookupsPerDay: null,
  callsPerDay: null,
  gapSeconds: null,
  lastCallAt: null,
  restUntil: null,
  leasedUntil: null,
  createdAt: new Date('2026-02-01T00:00:00.000Z'),
  holdsPeer: false,
  ...more,
});

describe('dayOf', () => {
  it('counts to 0 again at 00:00 UTC', () => {
    const used = account({ usageDay: '2026-03-10', lookupsToday: 150 });
    expect(dayOf(used, new Date('2026-03-10T23:59:59.999Z'), LIMITS).lookup).toEqual({ used: 150, limit: 150, left: 0 });
    expect(dayOf(used, new Date('2026-03-11T00:00:00.000Z'), LIMITS).lookup).toEqual({ used: 0, limit: 150, left: 150 });
  });

  it('keeps the day of a server whose clock is ahead', () => {
    const ahead = account({ usageDay: '2026-03-11', lookupsToday: 150 });
    expect(dayOf(ahead, NOW, LIMITS).lookup.left).toBe(0);
  });

  it('gives a quarter of both limits in the first 24 hours, of the own limits too', () => {
    const fresh = account({ createdAt: new Date('2026-03-09T12:00:00.001Z'), callsPerDay: 80 });
    expect(dayOf(fresh, NOW, LIMITS)).toMatchObject({ lookup: { limit: 37 }, call: { limit: 20 } });
    expect(dayOf(fresh, new Date('2026-03-10T12:00:00.001Z'), LIMITS)).toMatchObject({ lookup: { limit: 150 }, call: { limit: 80 } });
  });
});

describe('gapWaitMs', () => {
  it('stretches the gap by a factor from 1 to 2', () => {
    const called = account({ lastCallAt: new Date(NOW.getTime() - 5_000) });
    expect([gapWaitMs(called, LIMITS, NOW, 0), gapWaitMs(called, LIMITS, NOW, 1)]).toEqual([15_000, 35_000]);
    expect(gapWaitMs(account({ lastCallAt: NOW, gapSeconds: 3 }), LIMITS, NOW, 0)).toBe(3_000);
  });
});

describe('chooseAccount', () => {
  it('takes the account that resolved the target, although its gap ends later', () => {
    const holder = account({ id: 'holder', holdsPeer: true, lastCallAt: NOW });
    expect(chooseAccount([account({ id: 'free' }), holder], { kind: 'call', target: true }, NOW, LIMITS)?.id).toBe('holder');
  });

  it('takes the shortest gap, then the most lookups left', () => {
    const waiting = account({ id: 'waiting', lastCallAt: NOW });
    const used = account({ id: 'used', usageDay: '2026-03-10', lookupsToday: 9 });
    expect(chooseAccount([waiting, used, account({ id: 'fresh' })], { kind: 'lookup', target: false }, NOW, LIMITS)?.id).toBe('fresh');
    expect(chooseAccount([waiting, used], { kind: 'lookup', target: false }, NOW, LIMITS)?.id).toBe('used');
  });

  it('leaves out an account that has to look the target up and has no lookup left', () => {
    const spent = { usageDay: '2026-03-10', lookupsToday: 150 };
    expect(chooseAccount([account(spent)], { kind: 'call', target: true }, NOW, LIMITS)).toBeUndefined();
    expect(chooseAccount([account({ ...spent, holdsPeer: true })], { kind: 'call', target: true }, NOW, LIMITS)).toBeDefined();
  });
});

describe('readyAt', () => {
  it('gives the last of the gap, the rest, the lease and the day limit', () => {
    const at = (more: Record<string, unknown>): string => readyAt(account(more), 'lookup', NOW, LIMITS).toISOString();
    expect(at({})).toBe('2026-03-10T12:00:00.000Z');
    expect(at({ lastCallAt: NOW })).toBe('2026-03-10T12:00:20.000Z');
    expect(at({ lastCallAt: NOW, restUntil: new Date('2026-03-10T13:00:00.000Z') })).toBe('2026-03-10T13:00:00.000Z');
    expect(at({ leasedUntil: new Date('2026-03-10T12:10:00.000Z') })).toBe('2026-03-10T12:10:00.000Z');
    expect(at({ usageDay: '2026-03-10', lookupsToday: 150 })).toBe('2026-03-11T00:00:00.000Z');
  });

  it('gives the end of the first day when the full limit has room then', () => {
    const fresh = account({ createdAt: new Date('2026-03-09T18:00:00.000Z'), usageDay: '2026-03-10', lookupsToday: 37 });
    expect(readyAt(fresh, 'lookup', NOW, LIMITS).toISOString()).toBe('2026-03-10T18:00:00.000Z');
  });
});

describe('readyFor', () => {
  it('waits for a lookup when the account does not know the target', () => {
    const spent = { usageDay: '2026-03-10', lookupsToday: 150 };
    const at = (holdsPeer: boolean): string => readyFor(account({ ...spent, holdsPeer }), { kind: 'call', target: true }, NOW, LIMITS).toISOString();
    expect([at(false), at(true)]).toEqual(['2026-03-11T00:00:00.000Z', '2026-03-10T12:00:00.000Z']);
  });
});

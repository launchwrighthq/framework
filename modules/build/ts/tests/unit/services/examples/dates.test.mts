import { describe, expect, it } from 'vitest';
import { newestDate, shiftDates } from '../../../../src/services/examples/dates.mts';

const NOW = Date.parse('2026-12-16T12:00:00Z');

describe('newestDate', () => {
  it('finds the newest date-time in nested bodies', () => {
    const bodies = [{ items: [{ at: '2026-01-02T00:00:00Z' }, { at: '2026-03-01T10:00:00.500Z' }] }, ['2026-02-01T00:00:00+02:00']];
    expect(newestDate(bodies)).toBe(Date.parse('2026-03-01T10:00:00.500Z'));
  });

  it('leaves out a date after the limit', () => {
    expect(newestDate([{ at: '2026-03-01T10:00:00Z', expires: '2027-01-15T12:00:00Z' }], NOW)).toBe(Date.parse('2026-03-01T10:00:00Z'));
  });

  it('gives null when no string is a whole date-time', () => {
    expect(newestDate([{ day: '2026-01-02', note: 'at 2026-01-02T00:00:00Z', n: 3 }])).toBeNull();
  });
});

describe('shiftDates', () => {
  it('moves the newest date to the record time and keeps the gaps', () => {
    const [body] = shiftDates([{ a: '2026-03-01T10:00:00.000Z', b: '2026-02-28T10:00:00.000Z' }], NOW);
    expect(body).toEqual({ a: '2026-12-16T12:00:00.000Z', b: '2026-12-15T12:00:00.000Z' });
  });

  it('takes the offset from the newest date that is not after the record time', () => {
    // A session that expires 30 days after the record must not pull every date back 30 days.
    const now = Date.parse('2026-12-16T12:00:00Z');
    const [body] = shiftDates([{ createdAt: '2026-12-16T11:59:00Z', expiresAt: '2027-01-15T11:59:00Z', seenAt: '2026-12-15T11:59:00Z' }], now);
    expect(body).toEqual({ createdAt: '2026-12-16T12:00:00Z', expiresAt: '2027-01-15T12:00:00Z', seenAt: '2026-12-15T12:00:00Z' });
  });

  it('gives the bodies unchanged when every date is after the record time', () => {
    expect(shiftDates([{ expiresAt: '2027-01-15T12:00:00Z' }], NOW)).toEqual([{ expiresAt: '2027-01-15T12:00:00Z' }]);
  });

  it('moves the dates of every body by one offset', () => {
    expect(shiftDates([{ at: '2026-03-01T10:00:00Z' }, { at: '2026-03-02T10:00:00Z' }], NOW)).toEqual([{ at: '2026-12-15T12:00:00Z' }, { at: '2026-12-16T12:00:00Z' }]);
  });

  it('keeps the zone and the precision of each date', () => {
    // The record time loses its 999 ms: the offset is whole seconds.
    const [body] = shiftDates([{ zoned: '2026-03-01T13:00+03:00', fine: '2026-03-01T09:00:00.250000Z' }], NOW + 999);
    expect(body).toEqual({ zoned: '2026-12-16T15:00+03:00', fine: '2026-12-16T11:00:00.250000Z' });
  });

  it('leaves keys, numbers and date-only strings as they are', () => {
    const body = { '2026-03-01T10:00:00Z': 1, day: '2026-03-01', count: 4, at: '2026-03-01T10:00:00Z' };
    expect(shiftDates([body], NOW)).toEqual([{ '2026-03-01T10:00:00Z': 1, day: '2026-03-01', count: 4, at: '2026-12-16T12:00:00Z' }]);
  });

  it('gives the bodies unchanged when they hold no date', () => {
    expect(shiftDates([{ name: 'Ada' }], NOW)).toEqual([{ name: 'Ada' }]);
  });
});

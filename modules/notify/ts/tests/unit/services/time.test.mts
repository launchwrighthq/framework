import { describe, expect, it } from 'vitest';
import { capSlot, inQuietWindow, localMinutes, nextLocal, quietEnd, windowStart } from '../../../src/index.mts';

const at = (iso: string) => new Date(iso);

describe('quiet windows', () => {
  const night = { timezone: 'Europe/Berlin', start: '22:00', end: '07:00' };

  it('gives the window end for a time inside an overnight window', () => {
    // 23:30 in Berlin (UTC+1 in November) is 22:30 UTC. The window ends 07:00 Berlin, 06:00 UTC.
    expect(quietEnd(at('2026-11-11T22:30:00Z'), night)?.toISOString()).toBe('2026-11-12T06:00:00.000Z');
    // 03:15 Berlin, after midnight.
    expect(quietEnd(at('2026-11-12T02:15:42Z'), night)?.toISOString()).toBe('2026-11-12T06:00:00.000Z');
  });

  it('gives null outside the window, and at the exact end', () => {
    expect(quietEnd(at('2026-11-11T12:00:00Z'), night)).toBeNull();
    expect(quietEnd(at('2026-11-12T06:00:00Z'), night)).toBeNull();
    expect(inQuietWindow(at('2026-11-11T21:00:00Z'), night)).toBe(true);
  });

  it('handles a window inside one day and an empty window', () => {
    const lunch = { timezone: 'UTC', start: '12:00', end: '13:30' };
    expect(quietEnd(at('2026-11-11T12:10:00Z'), lunch)?.toISOString()).toBe('2026-11-11T13:30:00.000Z');
    expect(quietEnd(at('2026-11-11T13:30:00Z'), lunch)).toBeNull();
    expect(inQuietWindow(at('2026-11-11T12:10:00Z'), { timezone: 'UTC', start: '08:00', end: '08:00' })).toBe(false);
  });

  it('ends at the local time across a daylight saving change', () => {
    // Berlin leaves summer time on 2026-10-25 at 03:00 local. 23:00 local on the 24th is 21:00 UTC.
    // 07:00 local on the 25th is 06:00 UTC (UTC+1), not 05:00 UTC.
    expect(quietEnd(at('2026-10-24T21:00:00Z'), night)?.toISOString()).toBe('2026-10-25T06:00:00.000Z');
    // New York enters summer time on 2026-03-08. 23:00 local on the 7th is 04:00 UTC on the 8th.
    const ny = { timezone: 'America/New_York', start: '22:00', end: '07:00' };
    expect(quietEnd(at('2026-03-08T04:00:00Z'), ny)?.toISOString()).toBe('2026-03-08T11:00:00.000Z');
  });
});

describe('local time', () => {
  it('reads minutes since local midnight', () => {
    expect(localMinutes(at('2026-11-11T00:05:00Z'), 'Asia/Kolkata')).toBe(5 * 60 + 35);
    expect(localMinutes(at('2026-11-11T23:59:00Z'), 'UTC')).toBe(1439);
  });

  it('gives the next local hour after a time', () => {
    expect(nextLocal(at('2026-11-11T10:00:00Z'), 9 * 60, 'Europe/Berlin').toISOString()).toBe('2026-11-12T08:00:00.000Z');
    expect(nextLocal(at('2026-11-11T07:30:00Z'), 9 * 60, 'Europe/Berlin').toISOString()).toBe('2026-11-11T08:00:00.000Z');
    expect(nextLocal(at('2026-11-11T08:00:00Z'), 9 * 60, 'Europe/Berlin').toISOString()).toBe('2026-11-11T08:00:00.000Z');
  });
});

describe('windowStart', () => {
  const day = { startHour: 9, endHour: 23 };

  it('moves a time before the window to 09:00 local time across a DST change', () => {
    // 2026-03-29 is the spring change in Berlin: 06:00 local is 04:00 UTC, 09:00 local is 07:00 UTC.
    expect(windowStart(at('2026-03-29T04:00:00Z'), 'Europe/Berlin', day).toISOString()).toBe('2026-03-29T07:00:00.000Z');
    // The day before (UTC+1), 09:00 local is 08:00 UTC.
    expect(windowStart(at('2026-03-28T05:00:00Z'), 'Europe/Berlin', day).toISOString()).toBe('2026-03-28T08:00:00.000Z');
  });

  it('keeps a time inside the window and opens an overnight window', () => {
    expect(windowStart(at('2026-11-13T12:34:00Z'), 'UTC', day).toISOString()).toBe('2026-11-13T12:34:00.000Z');
    expect(windowStart(at('2026-11-13T23:00:00Z'), 'UTC', day).toISOString()).toBe('2026-11-14T09:00:00.000Z');
    expect(windowStart(at('2026-11-13T02:00:00Z'), 'UTC', { startHour: 20, endHour: 4 }).toISOString()).toBe('2026-11-13T02:00:00.000Z');
  });
});

describe('capSlot', () => {
  const cap = { maxPerDay: 2, minGapMs: 4 * 3_600_000 };

  it('keeps the gap and waits for the next day after two', () => {
    expect(capSlot(at('2026-11-13T12:00:00Z'), [at('2026-11-13T10:00:00Z')], cap).toISOString()).toBe('2026-11-13T14:00:00.000Z');
    expect(capSlot(at('2026-11-13T16:00:00Z'), [at('2026-11-13T10:00:00Z'), at('2026-11-13T15:00:00Z')], cap).toISOString()).toBe('2026-11-14T10:00:00.000Z');
  });

  it('counts planned times after the slot too', () => {
    // One sent 10 hours before and one planned 10 hours after: any 24 hours that hold both are full.
    const taken = [at('2026-11-13T02:00:00Z'), at('2026-11-13T22:00:00Z')];
    expect(capSlot(at('2026-11-13T12:00:00Z'), taken, cap).toISOString()).toBe('2026-11-14T02:00:00.000Z');
  });
});

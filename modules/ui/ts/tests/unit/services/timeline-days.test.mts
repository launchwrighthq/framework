import { describe, expect, it } from 'vitest';
import { dayLabel, exactTime, groupByDay } from '../../../src/services/timeline-days.mts';

const NOW = Date.UTC(2026, 11, 22, 12);
const GB = { timeZone: 'UTC', locale: 'en-GB' };

describe('dayLabel', () => {
  it('has a word for the days next to today and a year for the others', () => {
    const days = [22, 21, 23, 20].map((day) => dayLabel(Date.UTC(2026, 11, day, 1), NOW, GB));
    expect(days).toEqual(['Today, 22 Dec', 'Yesterday, 21 Dec', 'Tomorrow, 23 Dec', '20 Dec 2026']);
  });

  it('takes the word from the locale', () => {
    expect(dayLabel(NOW, NOW, { timeZone: 'UTC', locale: 'de' })).toBe('Heute, 22. Dez.');
  });
});

describe('groupByDay', () => {
  it('splits at midnight of the zone, not of UTC', () => {
    const events = [{ at: '2026-12-21T23:30:00Z' }, { at: '2026-12-21T12:00:00Z' }];
    const sizes = (timeZone: string): number[] => groupByDay(events, NOW, { timeZone, locale: 'en-GB' }).map((day) => day.events.length);
    expect([sizes('UTC'), sizes('Europe/Berlin')]).toEqual([[2], [1, 1]]);
  });

  it('keeps the given order: a day that comes back starts a new group', () => {
    const events = [{ at: '2026-12-22T09:00:00Z' }, { at: '2026-12-21T09:00:00Z' }, { at: '2026-12-22T08:00:00Z' }];
    expect(groupByDay(events, NOW, GB).map((day) => day.label)).toEqual(['Today, 22 Dec', 'Yesterday, 21 Dec', 'Today, 22 Dec']);
  });
});

describe('exactTime', () => {
  it('names the seconds and the zone', () => {
    expect(exactTime(new Date('2026-07-01T09:05:07Z'), { timeZone: 'Europe/London', locale: 'en-GB' })).toBe('1 Jul 2026, 10:05:07 BST');
  });
});

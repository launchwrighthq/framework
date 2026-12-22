// Days as instants in zones with a clock change at night, at midnight, over a date line and by half an hour.
import { describe, expect, it } from 'vitest';
import { addDays } from '../../../src/services/calendar-days.mts';
import { dayOf, daysOfRange, instantOf, minutesOf, rangeOfDays, startOfDay, zoneCity, zoneOffset } from '../../../src/services/zoned-days.mts';

const HOUR = 3_600_000;
const iso = (ms: number): string => new Date(ms).toISOString();

describe('rangeOfDays', () => {
  it.each([
    ['Europe/Berlin', '2026-12-01', '2026-12-14', '2026-11-30T23:00:00.000Z', '2026-12-14T23:00:00.000Z'],
    ['UTC', '2026-12-01', '2026-12-14', '2026-12-01T00:00:00.000Z', '2026-12-15T00:00:00.000Z'],
    ['America/New_York', '2026-07-04', '2026-07-04', '2026-07-04T04:00:00.000Z', '2026-07-05T04:00:00.000Z'],
    ['Asia/Kolkata', '2026-12-31', '2026-12-31', '2026-12-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z'],
    ['Pacific/Kiritimati', '2027-01-01', '2027-01-01', '2026-12-31T10:00:00.000Z', '2027-01-01T10:00:00.000Z'],
  ])('gives the edges of the days in %s', (zone, first, last, from, to) => {
    const range = rangeOfDays({ first, last }, zone);
    expect([iso(range.from), iso(range.to)]).toEqual([from, to]);
    expect(daysOfRange(range, zone)).toEqual({ first, last });
  });

  it.each([
    ['Europe/Berlin', '2026-03-29', 23],
    ['Europe/Berlin', '2026-10-25', 25],
    ['America/New_York', '2026-03-08', 23],
    ['America/New_York', '2026-11-01', 25],
    ['Australia/Lord_Howe', '2026-04-05', 24.5],
    ['Australia/Lord_Howe', '2026-10-04', 23.5],
    // The clock goes from 00:00 to 01:00, so the day has no midnight.
    ['America/Sao_Paulo', '2018-11-04', 23],
    // The clock goes back at midnight, so the evening of the day before runs twice.
    ['America/Sao_Paulo', '2018-02-17', 25],
    // The date line moved, so this day never was.
    ['Pacific/Apia', '2011-12-30', 0],
  ])('gives the day of %s on %s its length of %s hours', (zone, day, hours) => {
    const { from, to } = rangeOfDays({ first: day, last: day }, zone);
    expect((to - from) / HOUR).toBe(hours);
  });
});

describe('startOfDay', () => {
  it('is the end of the gap when the clock skips midnight from the evening before', () => {
    // Toronto went from 23:30 on 30 March to 00:30 on 31 March 1919.
    const start = startOfDay('1919-03-31', 'America/Toronto');
    expect(minutesOf(start, 'America/Toronto')).toBe(30);
    expect(dayOf(start - 1000, 'America/Toronto')).toBe('1919-03-30');
  });

  it.each(['Europe/London', 'America/Havana', 'Africa/Casablanca', 'Asia/Tehran', 'Pacific/Chatham', 'America/St_Johns'])(
    'gives the first second of each day of 2026 in %s',
    (zone) => {
      const wrong: string[] = [];
      for (let day = '2026-01-01'; day <= '2026-12-31'; day = addDays(day, 1)) {
        const start = startOfDay(day, zone);
        if (dayOf(start, zone) !== day || dayOf(start - 1000, zone) !== addDays(day, -1)) wrong.push(day);
      }
      expect(wrong).toEqual([]);
    },
  );
});

describe('instantOf', () => {
  it.each([
    ['a plain time', '2026-12-15', 9 * 60 + 30, '2026-12-15T08:30:00.000Z'],
    ['a skipped time, one hour on', '2026-03-29', 2 * 60 + 30, '2026-03-29T01:30:00.000Z'],
    ['the first of a repeated time', '2026-10-25', 2 * 60 + 30, '2026-10-25T00:30:00.000Z'],
    ['a time after the change', '2026-03-29', 12 * 60, '2026-03-29T10:00:00.000Z'],
  ])('gives %s in Berlin', (_name, day, minutes, expected) => {
    expect(iso(instantOf(day, minutes, 'Europe/Berlin'))).toBe(expected);
  });

  it('is the reverse of dayOf and minutesOf', () => {
    const at = instantOf('2026-06-30', 23 * 60 + 45, 'Asia/Kathmandu');
    expect([dayOf(at, 'Asia/Kathmandu'), minutesOf(at, 'Asia/Kathmandu')]).toEqual(['2026-06-30', 23 * 60 + 45]);
  });
});

describe('zone labels', () => {
  it('name the offset of the instant and the city', () => {
    const winter = Date.UTC(2026, 11, 15);
    const summer = Date.UTC(2026, 6, 15);
    expect(['Europe/Berlin', 'America/St_Johns', 'UTC'].map((zone) => zoneOffset(winter, zone))).toEqual(['UTC+1', 'UTC-3:30', 'UTC']);
    expect(zoneOffset(summer, 'Europe/Berlin')).toBe('UTC+2');
    expect([zoneCity('America/Argentina/Buenos_Aires'), zoneCity('UTC')]).toEqual(['Buenos Aires', 'UTC']);
  });
});

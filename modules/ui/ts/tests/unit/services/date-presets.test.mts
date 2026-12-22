import { describe, expect, it } from 'vitest';
import { PRESET_DAYS, presetRange } from '../../../src/services/date-presets.mts';

describe('PRESET_DAYS', () => {
  it.each([
    ['today', '2026-12-22', '2026-12-22'],
    ['yesterday', '2026-12-21', '2026-12-21'],
    ['last7', '2026-12-16', '2026-12-22'],
    ['last30', '2026-11-23', '2026-12-22'],
    ['last90', '2026-09-24', '2026-12-22'],
    ['thisMonth', '2026-12-01', '2026-12-22'],
    ['lastMonth', '2026-11-01', '2026-11-30'],
  ] as const)('%s runs from %s to %s', (name, first, last) => {
    expect(PRESET_DAYS[name]('2026-12-22')).toEqual({ first, last });
  });

  it('counts the last month over the end of the year', () => {
    expect(PRESET_DAYS.lastMonth('2027-01-31')).toEqual({ first: '2026-12-01', last: '2026-12-31' });
  });
});

describe('presetRange', () => {
  it('counts today in the zone, not in UTC', () => {
    // 23:30 UTC is already the next day in Berlin.
    const range = presetRange({ id: 'today', label: 'Today', days: PRESET_DAYS.today }, Date.UTC(2026, 11, 21, 23, 30), 'Europe/Berlin');
    expect(range).toEqual({ from: Date.UTC(2026, 11, 21, 23), to: Date.UTC(2026, 11, 22, 23) });
  });

  it('gives null for a preset with no bound', () => {
    expect(presetRange({ id: 'all', label: 'All time', days: () => null }, 0, 'UTC')).toBeNull();
  });
});

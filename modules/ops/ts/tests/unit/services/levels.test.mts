import { describe, expect, it } from 'vitest';
import { money, type StatusResult } from '../../../src/index.mts';
import { nextLevels, type ProbeFloors } from '../../../src/services/levels.mts';

const reading = (balance: number, ok = true): StatusResult => ({ supplier: 's', ok, balance: money(balance, 'USD'), detail: 'd', alerted: false });
const failed = (error: string): StatusResult => ({ supplier: 's', ok: false, detail: 'd', error, alerted: false });
const floors: ProbeFloors = { warnBelow: 50, criticalBelow: 20, ownFloor: true };

describe('nextLevels', () => {
  it.each([
    [100, 'ok'],
    [50, 'ok'],
    [49.99, 'warning'],
    [20, 'warning'],
    [19.99, 'critical'],
  ])('gives the balance %s against floors 50 and 20 the level %s', (balance, level) => {
    expect(nextLevels(reading(balance), floors).balance).toBe(level);
  });

  it('counts a driver that reads not ok as a warning unless the floors are its own', () => {
    expect(nextLevels(reading(100, false), { ...floors, ownFloor: false }).balance).toBe('warning');
    expect(nextLevels(reading(100, false), floors).balance).toBe('ok');
  });

  it('gives a reading that is not ok and has no balance a read warning', () => {
    expect(nextLevels({ supplier: 's', ok: false, detail: 'locked', alerted: false }, floors)).toEqual({ balance: 'ok', read: 'warning', failRuns: 0 });
  });

  it('keeps the balance level of the last reading through a failed read', () => {
    const before = nextLevels(reading(10), floors);
    expect(nextLevels(failed('ops.status.billing'), floors, before)).toEqual({ balance: 'critical', read: 'critical', failRuns: 1 });
  });

  it('raises a transient failure from info to warning on the third run in a row', () => {
    let levels = nextLevels(failed('ops.status.timeout'), floors);
    const seen = [levels.read];
    for (let i = 0; i < 2; i++) {
      levels = nextLevels(failed('ops.status.timeout'), floors, levels);
      seen.push(levels.read);
    }
    expect(seen).toEqual(['info', 'info', 'warning']);
    expect(nextLevels(reading(100), floors, levels)).toEqual({ balance: 'ok', read: 'ok', failRuns: 0 });
  });
});

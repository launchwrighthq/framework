import { describe, expect, it } from 'vitest';
import { ONLINE_MINUTES, onlineFigures, windowMinutes } from '../../../../src/analytics/services/online.mts';

const NOW = Date.parse('2026-12-18T10:00:30Z');
const minute = (iso: string): Date => new Date(iso);

describe('onlineFigures', () => {
  it('counts a user online now in the minute in progress', () => {
    // A beat with a 5 minute TTL at 09:58 keeps the user online at 10:00 without a beat in that minute.
    const figures = onlineFigures([{ start: minute('2026-12-18T09:58:00Z'), actorIds: ['a'] }], ['a'], NOW);
    expect(figures.minutes.at(-1)).toEqual({ at: '2026-12-18T10:00:00.000Z', users: 1 });
    expect(figures.minutes.at(-3)).toEqual({ at: '2026-12-18T09:58:00.000Z', users: 1 });
    expect(figures).toMatchObject({ last30: 1, last5: 1 });
  });

  it('counts a user of several minutes once in each window', () => {
    const slots = [
      { start: minute('2026-12-18T09:40:00Z'), actorIds: ['a', 'b'] },
      { start: minute('2026-12-18T09:57:00Z'), actorIds: ['a'] },
      { start: minute('2026-12-18T09:20:00Z'), actorIds: ['c'] },
    ];
    expect(onlineFigures(slots, [], NOW)).toMatchObject({ last30: 2, last5: 1 });
  });

  it('gives every minute of the window oldest first', () => {
    const starts = windowMinutes(NOW);
    expect(starts).toHaveLength(ONLINE_MINUTES);
    expect(new Date(starts[0] as number).toISOString()).toBe('2026-12-18T09:31:00.000Z');
    expect(new Date(starts.at(-1) as number).toISOString()).toBe('2026-12-18T10:00:00.000Z');
  });
});

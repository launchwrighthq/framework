import { describe, expect, it } from 'vitest';
import { countdownBoxes, countdownPill, countdownWords } from '../../../src/services/countdown-text.mts';

const DAY = 86_400;
const TWO_DAYS = 172_800;

describe('the countdown text', () => {
  it('leaves the days out of a countdown under a day', () => {
    expect([DAY, DAY - 1].map((seconds) => countdownBoxes(seconds, 'en').map((box) => box.unit))).toEqual([
      ['day', 'hour', 'minute', 'second'],
      ['hour', 'minute', 'second'],
    ]);
  });

  it('takes the plural form of each unit from the locale', () => {
    expect(countdownBoxes(DAY + 3600 + 120, 'en').map((box) => box.name)).toEqual(['day', 'hour', 'minutes', 'seconds']);
    expect(countdownBoxes(TWO_DAYS, 'de')[0]?.name).toBe('Tage');
  });

  it('writes the figures in the digits of the locale', () => {
    expect(countdownBoxes(45, 'fa').at(-1)?.figure).toBe('۴۵');
  });

  it('runs the hours of the pill past a day, and shows the days from two on', () => {
    expect(countdownPill(TWO_DAYS - 1, 'en')).toEqual({ day: null, figures: ['47', '59', '59'], lastDay: false });
    expect(countdownPill(TWO_DAYS + 10_800, 'en')).toEqual({ day: '2d', figures: ['03', '00'], lastDay: false });
    expect(countdownPill(59, 'en').lastDay).toBe(true);
  });

  it('says the time left after the label', () => {
    expect(countdownWords(61, 'Ends in', 'en')).toBe('Ends in 0 hours, 1 minute, 1 second');
  });
});

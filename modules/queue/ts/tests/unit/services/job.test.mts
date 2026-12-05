import { describe, expect, it } from 'vitest';
import { stepBackoffMs } from '../../../src/index.mts';

const STEPS = [60_000, 300_000, 900_000];

describe('stepBackoffMs', () => {
  it('gives the step of each attempt in list order', () => {
    expect([1, 2, 3].map((attempt) => stepBackoffMs(attempt, STEPS))).toEqual(STEPS);
  });

  it('repeats the last step after the end of the list', () => {
    expect([4, 5, 40].map((attempt) => stepBackoffMs(attempt, STEPS))).toEqual([STEPS[2], STEPS[2], STEPS[2]]);
  });

  it('refuses an attempt below one', () => {
    expect(() => stepBackoffMs(0, STEPS)).toThrow(expect.objectContaining({ code: 'queue.backoff.attempt' }));
  });

  it('refuses an empty list of steps', () => {
    expect(() => stepBackoffMs(1, [])).toThrow(expect.objectContaining({ code: 'queue.backoff.steps' }));
  });
});

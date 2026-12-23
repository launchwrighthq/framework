import { describe, expect, it } from 'vitest';
import { parseTestArgs, placeOf, placeWords, targetArgs } from '../../../src/services/test-args.mts';

describe('placeOf', () => {
  it('names the target of each place flag, and none without a flag', () => {
    expect(placeOf({})).toBeUndefined();
    expect(placeOf({ local: true })).toBe('local');
    expect(placeOf({ direct: true })).toBe('local');
    expect(placeOf({ devbox: true })).toBe('devbox-ssh');
    expect(placeOf({ target: 'actions' })).toBe('actions');
  });

  it('gives back the target that placeWords names', () => {
    expect([placeWords('local'), placeWords('devbox-ssh'), placeWords('lab')]).toEqual([['--local'], ['--devbox'], ['--target', 'lab']]);
  });

  it('refuses two places and a target that has a flag of its own', () => {
    expect(() => placeOf({ devbox: true, target: 'actions' })).toThrow('--devbox and --target name two places; give one');
    expect(() => placeOf({ target: 'local' })).toThrow('write --local, not --target local');
  });
});

describe('targetArgs', () => {
  it('keeps the selection and the runner flags and drops each flag that names a place', () => {
    const p = parseTestArgs(['./a', '--devbox', '--seed', '3', '--live', 'x', '--live', 'y', '--stress']);
    expect(targetArgs(p, ['modules/a'])).toEqual(['modules/a', '--stress', '--seed', '3', '--live', 'x', '--live', 'y']);
  });
});

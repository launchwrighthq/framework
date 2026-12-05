import { describe, expect, it } from 'vitest';
import { focusIndex } from '../../../../../src/app/services/ui/focus-keys.mts';

describe('focusIndex', () => {
  it.each([
    ['1', 2, 0],
    ['3', 0, 2],
    ['4', 0, null],
    ['ArrowRight', 2, 0],
    ['ArrowDown', 0, 1],
    ['ArrowLeft', 0, 2],
    ['ArrowUp', 1, 0],
    ['Enter', 1, null],
  ])('maps the key %s from variant %i of three to %s', (key, current, expected) => {
    expect(focusIndex(key, current, 3)).toBe(expected);
  });
});

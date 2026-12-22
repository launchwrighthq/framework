import { expect, it } from 'vitest';
import { sliderShare } from '../../../src/services/slider-share.mts';

it('gives the place of a value between the ends, and never leaves them', () => {
  expect([sliderShare(15, 10, 20), sliderShare(5, 10, 20), sliderShare(25, 10, 20)]).toEqual([0.5, 0, 1]);
});

it('gives the start for a range without a length', () => {
  expect(sliderShare(5, 5, 5)).toBe(0);
});

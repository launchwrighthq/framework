import { describe, expect, it } from 'vitest';
import { rangeOptions } from '../../../src/services/ranges.mts';

describe('rangeOptions', () => {
  it('starts each card on 30d when the config offers it', () => {
    expect(rangeOptions(['today', '7d', '30d', 'all'])).toEqual({ ranges: ['today', '7d', '30d', 'all'], defaultRange: '30d' });
  });

  it('starts each card on the first configured range without 30d', () => {
    expect(rangeOptions(['7d', 'today', 'all'])).toEqual({ ranges: ['7d', 'today', 'all'], defaultRange: '7d' });
  });
});

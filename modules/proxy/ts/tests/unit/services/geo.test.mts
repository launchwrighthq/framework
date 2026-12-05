import { describe, expect, it } from 'vitest';
import { centroids } from '../../../src/services/geo.mts';
import { fixture } from '../../support/recorded.mts';

describe('centroids', () => {
  it('reads the table of fixtures/geo with a centroid per ISO code', () => {
    const table = centroids();
    expect(Object.keys(table)).toEqual(Object.keys(fixture('geo', 'country-centroids.json')));
    expect(Object.keys(table).every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { shotStates } from '../../../../../src/app/services/ui/frame-url.mts';

const shots = (names: string[]): string[] => names.map((name) => `/lab/files/lab/pricing/shots/${name}`);

describe('shotStates', () => {
  it('reads the states of each variant from its shot names', () => {
    const found = shotStates(shots(['a-empty-phone-web.webp', 'a-empty-desktop-web.webp', 'a-long-text-phone-telegram.webp', 'current-many-phone-web.webp']), ['current', 'a'], ['phone', 'desktop'], ['web', 'telegram']);
    expect(found).toEqual({ current: ['many'], a: ['empty', 'long-text'] });
  });

  it('gives no state for the default shot of a variant without states', () => {
    expect(shotStates(shots(['a-default-phone-web.webp']), ['a'], ['phone'], ['web'])).toEqual({ a: [] });
  });

  it('leaves the shots of a longer variant id to that variant', () => {
    const found = shotStates(shots(['a-empty-phone-web.webp', 'a-wide-many-phone-web.webp']), ['a', 'a-wide'], ['phone'], ['web']);
    expect(found).toEqual({ a: ['empty'], 'a-wide': ['many'] });
  });
});

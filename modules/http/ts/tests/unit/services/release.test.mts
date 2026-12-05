import { describe, expect, it } from 'vitest';
import { parseClientHeader, RELEASE_HEADER, withRelease } from '../../../src/index.mts';

describe('parseClientHeader', () => {
  it('gives the surface, version and release of a valid header', () => {
    expect(parseClientHeader('ios/1.4.0/1842-a1b2c3d')).toEqual({ surface: 'ios', version: '1.4.0', release: '1842-a1b2c3d' });
    expect(parseClientHeader('cli/1.5.0-rc.1/dev')).toEqual({ surface: 'cli', version: '1.5.0-rc.1', release: 'dev' });
  });

  it.each([
    ['an absent header', null],
    ['an empty header', ''],
    ['two parts', 'ios/1.4.0'],
    ['four parts', 'ios/1.4.0/1842-a1b2c3d/x'],
    ['an upper case surface', 'IOS/1.4.0/1842-a1b2c3d'],
    ['a version with build metadata', 'ios/1.4.0+7/1842-a1b2c3d'],
    ['a version that is not semver', 'ios/1.4/1842-a1b2c3d'],
    ['a release with a long sha', 'ios/1.4.0/1842-a1b2c3d4'],
    ['a release with no build', 'ios/1.4.0/a1b2c3d'],
    ['a value over 128 characters', `ios/1.4.0-${'a'.repeat(120)}/dev`],
  ])('gives undefined and no error for %s', (_case, value) => {
    expect(parseClientHeader(value)).toBeUndefined();
  });
});

describe('withRelease', () => {
  it('sets the release header on a response with immutable headers', async () => {
    const res = withRelease(Response.redirect('https://example.com/next', 302), '1842-a1b2c3d');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://example.com/next');
    expect(res.headers.get(RELEASE_HEADER)).toBe('1842-a1b2c3d');
  });
});

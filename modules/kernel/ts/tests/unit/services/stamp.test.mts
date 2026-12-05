import { describe, expect, it } from 'vitest';
import { DEV_RELEASE, devStamp, LaunchwrightError, parseVersion, RELEASE_ID, type Stamp, stampConfig } from '../../../src/index.mts';

const stamp: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' };

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof LaunchwrightError ? `${e.code}:${String(e.context.problem ?? '')}` : 'other';
  }
  return undefined;
}

describe('stampConfig', () => {
  it('accepts a CI stamp and a dev stamp with no commit', () => {
    expect(stampConfig.parse(stamp)).toEqual(stamp);
    expect(stampConfig.parse({ ...stamp, version: '1.5.0-rc.1', release: DEV_RELEASE, commit: null })).toMatchObject({ release: 'dev', commit: null });
  });

  it.each([
    ['version', { version: '1.4.0+build.7' }],
    ['version', { version: '1.4' }],
    ['release', { release: 'a1b2c3d' }],
    ['release', { release: '0-a1b2c3d' }],
    ['release', { release: '1842-A1B2C3D' }],
    ['commit', { commit: 'a1b2c3d' }],
    ['builtAt', { builtAt: 'yesterday' }],
    ['extra', { extra: 1 }],
  ])('refuses a bad %s field', (_field, patch) => {
    expect(stampConfig.safeParse({ ...stamp, ...patch }).success).toBe(false);
  });

  it('matches the release id pattern of the spec', () => {
    expect(RELEASE_ID.test('1842-a1b2c3d')).toBe(true);
    expect(RELEASE_ID.test('1234567890-a1b2c3d')).toBe(false);
  });
});

describe('devStamp', () => {
  it('gives version 0.0.0, release dev and the given time', () => {
    expect(devStamp(new Date('2026-11-20T10:31:07Z'))).toEqual({ version: '0.0.0', release: DEV_RELEASE, commit: null, builtAt: '2026-11-20T10:31:07.000Z' });
  });
});

describe('parseVersion', () => {
  it('reads one line with or without a final newline', () => {
    expect(parseVersion('1.4.0\n')).toBe('1.4.0');
    expect(parseVersion('0.1.0')).toBe('0.1.0');
    expect(parseVersion('2.0.0-rc.1\r\n')).toBe('2.0.0-rc.1');
  });

  it('refuses more than one line, an empty file and a version that is not semver', () => {
    expect(codeOf(() => parseVersion('1.4.0\n1.5.0\n'))).toBe('release.version.file:lines');
    expect(codeOf(() => parseVersion('1.4.0\n\n'))).toBe('release.version.file:lines');
    expect(codeOf(() => parseVersion(''))).toBe('release.version.file:semver');
    expect(codeOf(() => parseVersion('v1.4.0\n'))).toBe('release.version.file:semver');
    expect(codeOf(() => parseVersion('1.4.0+7\n'))).toBe('release.version.file:semver');
  });
});

// The x-lw-client value, the version order and the client.outdated answer.
import { describe, expect, it } from 'vitest';
import { ClientApiError, clientHeaderValue, compareVersions, createUpdateGate, isClientSurface, isOutdated, minVersionOf } from '../../../src/index.mts';

const outdated = new ClientApiError(426, 'client.outdated', 'Update the app', { body: { error: { code: 'client.outdated', message: 'Update the app', minVersion: '1.5.0' } } });

describe('clientHeaderValue', () => {
  it('joins the surface, the version and the release', () => {
    expect(clientHeaderValue('ios', { version: '1.4.0', release: '1842-a1b2c3d' })).toBe('ios/1.4.0/1842-a1b2c3d');
  });
});

describe('isClientSurface', () => {
  it('accepts ios, android and cli only', () => {
    expect(['ios', 'android', 'cli', 'browser', 'miniapp'].map(isClientSurface)).toEqual([true, true, true, false, false]);
  });
});

describe('compareVersions', () => {
  it.each([
    ['1.4.0', '1.5.0', -1],
    ['1.10.0', '1.9.9', 1],
    ['2.0.0', '2.0.0', 0],
    ['1.5.0-rc.1', '1.5.0', -1],
    ['1.5.0-rc.2', '1.5.0-rc.10', -1],
    ['1.5.0-alpha', '1.5.0-1', 1],
    ['1.5.0-rc', '1.5.0-rc.1', -1],
  ])('orders %s against %s by semver precedence', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
  });

  it('refuses a value that is not semver', () => {
    expect(() => compareVersions('1.4', '1.5.0')).toThrow(expect.objectContaining({ code: 'kernel.version.invalid' }));
  });
});

describe('isOutdated', () => {
  it('knows the 426 client.outdated answer and its minimum version', () => {
    expect(isOutdated(outdated)).toBe(true);
    expect(minVersionOf(outdated)).toBe('1.5.0');
    expect(isOutdated(new ClientApiError(426, 'other.code', 'x'))).toBe(false);
    expect(isOutdated(new Error('x'))).toBe(false);
    expect(minVersionOf(new Error('x'))).toBeUndefined();
  });
});

describe('createUpdateGate', () => {
  it('turns required on a client.outdated answer only', () => {
    const gate = createUpdateGate();
    gate.observe(new ClientApiError(401, 'auth.required', 'Sign in'));
    expect(gate.get()).toEqual({ required: false });
    gate.observe(outdated);
    expect(gate.get()).toEqual({ required: true, minVersion: '1.5.0' });
  });
});

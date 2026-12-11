import { describe, expect, it } from 'vitest';
import { absoluteBinary } from '../../../src/services/tailnet-access.mts';

describe('absoluteBinary', () => {
  it('gives the first folder of PATH that holds the binary', () => {
    const files = new Set(['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale']);
    const env = { PATH: '/usr/bin:/opt/homebrew/bin:/usr/local/bin' };
    expect(absoluteBinary('tailscale', 'darwin', env, (p) => files.has(p))).toBe('/opt/homebrew/bin/tailscale');
  });

  it('keeps an absolute path and a name that no folder holds', () => {
    const none = (): boolean => false;
    expect(absoluteBinary('/usr/bin/tailscale', 'linux', { PATH: '/bin' }, none)).toBe('/usr/bin/tailscale');
    expect(absoluteBinary('tailscale', 'linux', { PATH: '/bin' }, none)).toBe('tailscale');
    expect(absoluteBinary('tailscale', 'linux', {}, none)).toBe('tailscale');
  });

  it('finds the .exe file in a folder of Path on win32', () => {
    const files = new Set(['C:\\Program Files\\Tailscale\\tailscale.exe']);
    const env = { Path: 'C:\\Windows;C:\\Program Files\\Tailscale' };
    expect(absoluteBinary('tailscale', 'win32', env, (p) => files.has(p))).toBe('C:\\Program Files\\Tailscale\\tailscale.exe');
  });
});

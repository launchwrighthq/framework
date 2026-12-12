import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devTailnetRoot, instanceSocket } from '../../../src/index.mts';

const HOME = '/home/dev';

describe('devTailnetRoot', () => {
  it('takes DEV_TAILNET_DIR before XDG_STATE_HOME', () => {
    expect(devTailnetRoot({ DEV_TAILNET_DIR: '/srv/tailnet', XDG_STATE_HOME: '/state' }, HOME, 'linux')).toBe('/srv/tailnet');
  });

  it('puts dev-tailscale under XDG_STATE_HOME when it is set', () => {
    expect(devTailnetRoot({ XDG_STATE_HOME: '/state' }, HOME, 'linux')).toBe('/state/dev-tailscale');
  });

  it.each(['linux', 'darwin'] as const)('falls back to the local state folder of the home on %s', (platform) => {
    expect(devTailnetRoot({ DEV_TAILNET_DIR: '', XDG_STATE_HOME: '' }, HOME, platform)).toBe(posix.join(HOME, '.local', 'state', 'dev-tailscale'));
  });

  it('puts dev-tailscale under LOCALAPPDATA on win32, else under AppData\\Local of the profile', () => {
    expect(devTailnetRoot({ LOCALAPPDATA: 'C:\\Users\\Dev\\AppData\\Local' }, 'C:\\Users\\Dev', 'win32')).toBe('C:\\Users\\Dev\\AppData\\Local\\dev-tailscale');
    expect(devTailnetRoot({}, 'C:\\Users\\Dev', 'win32')).toBe('C:\\Users\\Dev\\AppData\\Local\\dev-tailscale');
  });
});

describe('instanceSocket', () => {
  it('gives the tailscaled socket inside the instance folder', () => {
    expect(instanceSocket('tailscale', 'shop-web', '/state/dev-tailscale')).toBe('/state/dev-tailscale/shop-web/tailscaled.sock');
  });

  it.each(['Bad_Name', '../shop', '', 'a'.repeat(31)])('refuses the instance name %j', (name) => {
    expect(() => instanceSocket('tailscale', name, '/state/dev-tailscale')).toThrow(expect.objectContaining({ code: 'tunnel.tailscale.instance' }));
  });
});

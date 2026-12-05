import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devTailnetRoot, instanceSocket } from '../../../src/index.mts';

const HOME = '/home/dev';

describe('devTailnetRoot', () => {
  it('takes DEV_TAILNET_DIR before XDG_STATE_HOME', () => {
    expect(devTailnetRoot({ DEV_TAILNET_DIR: '/srv/tailnet', XDG_STATE_HOME: '/state' }, HOME)).toBe('/srv/tailnet');
  });

  it('puts dev-tailscale under XDG_STATE_HOME when it is set', () => {
    expect(devTailnetRoot({ XDG_STATE_HOME: '/state' }, HOME)).toBe('/state/dev-tailscale');
  });

  it('falls back to the local state folder of the home', () => {
    expect(devTailnetRoot({ DEV_TAILNET_DIR: '', XDG_STATE_HOME: '' }, HOME)).toBe(join(HOME, '.local', 'state', 'dev-tailscale'));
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

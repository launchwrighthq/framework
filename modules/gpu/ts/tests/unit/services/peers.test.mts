import * as config from '@launchwrighthq/config';
import { describe, expect, it } from 'vitest';
import { type ConfigPeer, configPeer } from '../../../src/services/peers.mts';

describe('configPeer', () => {
  it('gives the token and the table of the installed config module', async () => {
    const real: ConfigPeer = config;
    const peer = await configPeer();
    expect(peer?.DYNAMIC_CONFIG).toBe(real.DYNAMIC_CONFIG);
    expect(peer?.configOverrides).toBe(real.configOverrides);
  });
});

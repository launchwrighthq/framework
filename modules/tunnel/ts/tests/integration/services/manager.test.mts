import { join } from 'node:path';
import { createContainer } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { tunnelConfig, TunnelManager } from '../../../src/index.mts';
import { BIN, scratch } from '../../support/stubs.mts';
import { HOST } from '../../support/drivers.mts';

const managers: TunnelManager[] = [];

afterEach(async () => {
  await Promise.all(managers.splice(0).map((m) => m.closeAll()));
});

describe('TunnelManager', () => {
  it('gives section key targetHost to each tool driver that sets no targetHost', async () => {
    const s = await scratch();
    const env = { STUB_ARGS_FILE: s.argsFile };
    const config = tunnelConfig.parse({
      default: 'cloudflared',
      targetHost: '192.0.2.10',
      drivers: {
        cloudflared: { binary: join(BIN, 'cloudflared'), readiness: 'off', env },
        ngrok: { binary: join(BIN, 'ngrok'), readiness: 'off', targetHost: '192.0.2.20', env },
        tailscale: { binary: join(BIN, 'tailscale'), readiness: 'off', env },
      },
    });
    const manager = new TunnelManager(config, createContainer(), { host: HOST });
    managers.push(manager);
    await manager.driver().open(41080);
    await manager.driver('ngrok').open(41081);
    await manager.driver('tailscale').open(41082);
    expect(await s.args()).toEqual([
      'tunnel --url http://192.0.2.10:41080',
      'http 192.0.2.20:41081 --log stdout --log-format json',
      'status --json',
      'serve status --json',
      'serve --bg --https=443 http://192.0.2.10:41082',
    ]);
  });

  it('points each tool driver at 127.0.0.1 when the section sets no targetHost', () => {
    expect(tunnelConfig.parse({}).targetHost).toBe('127.0.0.1');
  });
});

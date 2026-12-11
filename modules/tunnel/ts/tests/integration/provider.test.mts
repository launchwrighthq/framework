import { join } from 'node:path';
import { createContainer } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { tunnelConfig, TunnelManager } from '../../src/index.mts';
import { readinessStub, type ReadinessStub } from '../../src/testing/index.mts';
import { BIN, rejection } from '../support/stubs.mts';
import { HOST } from '../support/drivers.mts';

// The tool drivers start the stub binaries of fixtures/bin, so this provider case is an
// integration test. tests/unit/provider.test.mts holds the cases that start no process.
let stub: ReadinessStub | undefined;
const managers: TunnelManager[] = [];

afterEach(async () => {
  for (const m of managers.splice(0)) await m.closeAll();
  await stub?.close();
  stub = undefined;
});

describe('tunnelProvider', () => {
  it('gives section tunnel.readiness to each tool driver, and a driver key readiness wins', async () => {
    stub = await readinessStub({ failFirst: 1 });
    const config = {
      default: 'ngrok',
      readiness: { timeoutMs: 1000, intervalMs: 500 },
      drivers: { ngrok: { binary: join(BIN, 'ngrok') }, cloudflared: { binary: join(BIN, 'cloudflared'), readiness: 'off' } },
    };
    const manager = new TunnelManager(tunnelConfig.parse(config), createContainer(), { host: HOST, readiness: stub.deps });
    managers.push(manager);
    const t = await manager.driver().open(41040);
    expect(t.readiness).toEqual({ address: '127.0.0.1', status: 200, attempts: 2 });
    expect((await manager.driver('cloudflared').open(41041)).readiness).toBeUndefined();
    await manager.closeAll();
    const strict = new TunnelManager(tunnelConfig.parse({ ...config, readiness: { timeoutMs: 400, intervalMs: 500, retryStatus: [200, 530] } }), createContainer(), {
      host: HOST,
      readiness: stub.deps,
    });
    managers.push(strict);
    expect((await rejection(strict.driver().open(41042))).code).toBe('tunnel.not-ready');
  });
});

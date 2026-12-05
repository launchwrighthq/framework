import { join } from 'node:path';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CaddyTailscaleTunnelDriver, CloudflaredTunnelDriver, NgrokTunnelDriver, TailscaleTunnelDriver, type TunnelDriver } from '../../../../src/index.mts';
import { readinessStub, type ReadinessStub, type ReadinessStubOptions, tunnelContract } from '../../../../src/testing/index.mts';
import { CADDY, recordedCaddy } from '../../../support/caddy.mts';
import { BIN, ended, rejection } from '../../../support/stubs.mts';

// Each real driver runs the contract against a stub binary from fixtures/bin, and
// caddy-tailscale also against the recorded Caddy admin API of fixtures/caddy. A stub is a child
// process, so these runs are integration tests. tests/contract/tunnel.test.mts runs the fake driver. The readiness
// check runs against the recorded DoH answer and a loopback stub: the first DoH query of a name is
// NXDOMAIN and the first request of a host gets 530, so each driver must retry before open() resolves.
const FIRST_FAILS: ReadinessStubOptions = { nxdomainFirst: 1, failFirst: 1 };

type Make = (stub: ReadinessStub, cfg?: Record<string, unknown>) => TunnelDriver;

const DRIVERS: Array<[string, Make]> = [
  ['cloudflared', (stub, cfg = {}) => new CloudflaredTunnelDriver({ binary: join(BIN, 'cloudflared'), timeoutMs: 5000, ...cfg }, { readiness: stub.deps })],
  ['ngrok', (stub, cfg = {}) => new NgrokTunnelDriver({ binary: join(BIN, 'ngrok'), timeoutMs: 5000, ...cfg }, { readiness: stub.deps })],
  ['tailscale', (stub, cfg = {}) => new TailscaleTunnelDriver({ binary: join(BIN, 'tailscale'), timeoutMs: 5000, ...cfg }, { readiness: stub.deps })],
  [
    'caddy-tailscale',
    (stub, cfg = {}) =>
      new CaddyTailscaleTunnelDriver(
        { binary: join(BIN, 'tailscale'), admin: CADDY.admin, server: CADDY.server, domain: 'dev.example.test', prefix: 'devbox', ...cfg },
        { fetch: recordedCaddy().fetch, readiness: stub.deps },
      ),
  ],
];

for (const [name, make] of DRIVERS) {
  describe(`${name} on the stub`, () => {
    let stub: ReadinessStub;
    beforeAll(async () => {
      stub = await readinessStub(FIRST_FAILS);
    });
    afterAll(() => stub.close());
    runContract(tunnelContract, () => make(stub));
  });
}

describe('readiness of each tool driver', () => {
  it.each(DRIVERS)('%s retries through NXDOMAIN and 530, then resolves with the pinned address', async (name, make) => {
    const stub = await readinessStub(FIRST_FAILS);
    try {
      const d = make(stub, { readiness: { intervalMs: 500 } });
      const t = await d.open(41030);
      // tailscale serve pins its tailnet address and sends no DoH query. The others resolve the name
      // on each attempt: NXDOMAIN, then 127.0.0.1 with HTTP 530, then 127.0.0.1 with HTTP 200.
      const tailnet = name === 'tailscale';
      const pinned = tailnet ? '100.64.0.5' : '127.0.0.1';
      expect(t.readiness).toEqual({ address: pinned, status: 200, attempts: tailnet ? 2 : 3 });
      expect(stub.queries.filter((q) => q.type === 'A').map((q) => q.name)).toEqual(tailnet ? [] : Array(3).fill(new URL(t.url).hostname));
      expect(stub.requests.map((r) => r.pinned)).toEqual([pinned, pinned]);
      expect(stub.requests.map((r) => r.host)).toEqual([new URL(t.url).host, new URL(t.url).host]);
      expect(stub.now()).toBe(tailnet ? 500 : 1000);
      await d.closeAll();
    } finally {
      await stub.close();
    }
  });

  it.each(DRIVERS)('%s fails with tunnel.not-ready after timeoutMs and leaves no tunnel', async (_name, make) => {
    const stub = await readinessStub({ always: 530 });
    try {
      const d = make(stub, { readiness: { timeoutMs: 3000, intervalMs: 1000 } });
      const err = await rejection(d.open(41031));
      expect(err.code).toBe('tunnel.not-ready');
      expect(err.message).toContain('within 3000 ms');
      expect(err.message).toContain('HTTP 530');
      expect(err.context).toMatchObject({ stage: 'https', timeoutMs: 3000, resolver: 'https://dns.google' });
      expect(await d.status()).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it('stops the tool process when the URL never answers', async () => {
    const stub = await readinessStub({ always: 530 });
    try {
      let pid: number | undefined;
      const d = new CloudflaredTunnelDriver({ binary: join(BIN, 'cloudflared'), timeoutMs: 5000, readiness: { timeoutMs: 1000 } }, {
        readiness: {
          ...stub.deps,
          clock: {
            ...stub.deps.clock!,
            sleep: async (ms) => {
              pid ??= (await d.status())[0]?.pid;
              await stub.deps.clock!.sleep(ms);
            },
          },
        },
      });
      expect((await rejection(d.open(41032))).code).toBe('tunnel.not-ready');
      expect(pid).toBeGreaterThan(0);
      expect(await ended(pid as number)).toBe(true);
    } finally {
      await stub.close();
    }
  });

  it.each(DRIVERS)("%s skips the check with readiness: 'off'", async (_name, make) => {
    const stub = await readinessStub();
    try {
      const d = make(stub, { readiness: 'off' });
      const t = await d.open(41033);
      expect(t.readiness).toBeUndefined();
      expect(stub.queries).toEqual([]);
      expect(stub.requests).toEqual([]);
      await d.closeAll();
    } finally {
      await stub.close();
    }
  });
});

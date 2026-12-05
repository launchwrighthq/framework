import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { TUNNEL_SPEC_VERSION, type TunnelDriver } from '../drivers/tunnel/contract.mts';

/** Runs `fn`, then closes every tunnel of the driver, also when `fn` throws. */
async function using(d: TunnelDriver, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } finally {
    await d.closeAll();
  }
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return (err as LaunchwrightError).code;
}

/** The contract suite of the `tunnel` driver kind. Every tunnel driver must pass it. The case names are in `fixtures/contract/tunnel.cases.json`. */
export const tunnelContract = defineContract<TunnelDriver>('tunnel', TUNNEL_SPEC_VERSION, [
  {
    name: 'open gives an https URL and status lists the tunnel',
    async run(d) {
      await using(d, async () => {
        const t = await d.open(41001);
        expect(t.url).toMatch(/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/);
        const list = await d.status();
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ port: 41001, url: t.url });
      });
    },
  },
  {
    name: 'close drops the tunnel from status, and a second close does nothing',
    async run(d) {
      await using(d, async () => {
        const t = await d.open(41002);
        await t.close();
        expect(await d.status()).toEqual([]);
        await t.close();
        expect(await d.status()).toEqual([]);
      });
    },
  },
  {
    name: 'two tunnels to two ports have two URLs',
    async run(d) {
      await using(d, async () => {
        const a = await d.open(41003);
        const b = await d.open(41004);
        expect(a.url).not.toBe(b.url);
        expect((await d.status()).map((i) => i.port).sort()).toEqual([41003, 41004]);
      });
    },
  },
  {
    name: 'open rejects a port outside 1 to 65535 with tunnel.port.invalid',
    async run(d) {
      for (const port of [0, 65536, 1.5, -1]) {
        expect(await codeOf(d.open(port))).toBe('tunnel.port.invalid');
      }
      expect(await d.status()).toEqual([]);
    },
  },
  {
    name: 'a hostname gives that URL, or tunnel.hostname.unsupported without the capability',
    async run(d) {
      await using(d, async () => {
        const opts = { hostname: 'dev.example.test', name: 'lw-dev' };
        if (d.supports('hostname')) {
          const t = await d.open(41005, opts);
          expect(t.url).toBe('https://dev.example.test');
        } else {
          expect(await codeOf(d.open(41005, opts))).toBe('tunnel.hostname.unsupported');
        }
      });
    },
  },
  // A tool driver runs the check. Run it with `readinessStub()` deps: the URL then
  // answers only on a later attempt. The fake driver and `readiness: 'off'` skip the check.
  {
    name: 'open resolves only after the URL answers over HTTPS, and tells the readiness result',
    async run(d) {
      await using(d, async () => {
        const t = await d.open(41008);
        if (t.readiness === undefined) return;
        expect(t.readiness.attempts).toBeGreaterThanOrEqual(1);
        expect(t.readiness.address).toMatch(/^[0-9a-f.:]+$/i);
        expect(t.readiness.status).toBeGreaterThanOrEqual(100);
        expect(t.readiness.status).not.toBe(530);
        expect((await d.status()).map((i) => i.url)).toContain(t.url);
      });
    },
  },
  {
    name: 'closed resolves after close and after closeAll',
    async run(d) {
      await using(d, async () => {
        const a = await d.open(41009);
        const b = await d.open(41010);
        await a.close();
        await a.closed;
        await d.closeAll();
        await b.closed;
        expect(await d.status()).toEqual([]);
      });
    },
  },
  {
    name: 'closeAll closes every tunnel',
    async run(d) {
      await using(d, async () => {
        await d.open(41006);
        await d.open(41007);
        await d.closeAll();
        expect(await d.status()).toEqual([]);
      });
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/tunnel.cases.json') });

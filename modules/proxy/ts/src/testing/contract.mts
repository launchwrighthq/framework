import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import {
  type Lease,
  PROXY_CAPABILITIES,
  PROXY_SCHEMES,
  PROXY_SPEC_VERSION,
  ProxyEndpoint,
  type ProxyProvider,
} from '../drivers/proxy/contract.mts';

async function rejectsWith(fn: () => Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof LaunchwrightError, `expected LaunchwrightError ${code}, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

function dialable(d: ProxyProvider, p: ProxyEndpoint): void {
  assert.ok(p instanceof ProxyEndpoint);
  assert.equal(p.profile, d.profile);
  assert.equal(p.driver, d.name);
  assert.ok(p.id.length > 0);
  assert.ok(PROXY_SCHEMES.includes(p.scheme), p.scheme);
  assert.ok(p.host.length > 0);
  assert.ok(Number.isInteger(p.port) && p.port >= 1 && p.port <= 65535);
}

function checkLease(d: ProxyProvider, lease: Lease, identity: string, sticky: boolean): void {
  assert.ok(lease.id.length > 0);
  assert.equal(lease.identity, identity);
  assert.equal(lease.profile, d.profile);
  assert.equal(lease.sticky, sticky);
  assert.ok(lease.createdAt instanceof Date);
  dialable(d, lease.proxy);
}

/**
 * The contract suite of the `proxy` driver kind. The Python suite has the
 * same cases with the same names; `fixtures/contract/proxy.cases.json` lists them.
 * Every driver runs it: `runContract(proxyContract, () => new MyDriver(...))`. A real driver
 * runs on recorded answers that know the identities `session-1` to `session-4`.
 */
export const proxyContract = defineContract<ProxyProvider>('proxy', PROXY_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(d) {
      for (const cap of d.capabilities) assert.ok((PROXY_CAPABILITIES as readonly string[]).includes(cap), `unknown capability ${cap}`);
      if (d.supports('rotate')) assert.equal(typeof d.rotate, 'function');
      if (d.supports('replace')) assert.equal(typeof d.replace, 'function');
    },
  },
  {
    name: 'inventory lists dialable proxies, or none without the capability',
    async run(d) {
      const list = await d.inventory();
      if (!d.supports('inventory')) {
        assert.deepEqual(list, []);
        return;
      }
      assert.ok(list.length > 0);
      for (const p of list) dialable(d, p);
      assert.equal(new Set(list.map((p) => p.id)).size, list.length, 'proxy ids are unique');
    },
  },
  {
    name: 'a lease names the identity, the provider and a dialable proxy',
    async run(d) {
      checkLease(d, await d.lease('session-1', { sticky: true }), 'session-1', true);
      checkLease(d, await d.lease('session-1', { sticky: false }), 'session-1', false);
    },
  },
  {
    name: 'a sticky lease gives the same proxy to one identity until release',
    async run(d) {
      const a = await d.lease('session-1', { sticky: true });
      const b = await d.lease('session-1', { sticky: true });
      assert.equal(b.id, a.id);
      assert.equal(b.proxy.url(), a.proxy.url());
    },
  },
  {
    name: 'two identities get different sticky proxies',
    async run(d) {
      const a = await d.lease('session-1', { sticky: true });
      const b = await d.lease('session-2', { sticky: true });
      assert.notEqual(b.proxy.url(), a.proxy.url());
    },
  },
  {
    name: 'release ends a lease and a second release is no error',
    async run(d) {
      const a = await d.lease('session-1', { sticky: true });
      await d.release(a);
      await d.release(a);
      const b = await d.lease('session-1', { sticky: true });
      assert.notEqual(b.id, a.id);
      checkLease(d, b, 'session-1', true);
    },
  },
  {
    name: 'a lease skips excluded proxies',
    async run(d) {
      const a = await d.lease('session-3', { sticky: true });
      const b = await d.lease('session-3', { sticky: true, exclude: [a.proxy.id] });
      assert.notEqual(b.proxy.id, a.proxy.id);
    },
  },
  {
    name: 'a lease in a country gives a proxy of that country, with the capability',
    async run(d) {
      if (!d.supports('country')) return;
      const lease = await d.lease('session-4', { sticky: true, country: 'DE' });
      assert.equal(lease.proxy.country, 'DE');
    },
  },
  {
    name: 'a lease refuses an empty identity and a bad country',
    async run(d) {
      await rejectsWith(() => d.lease('', { sticky: true }), 'proxy.identity.invalid');
      await rejectsWith(() => d.lease('session-1', { sticky: true, country: 'Germany' }), 'proxy.country.invalid');
    },
  },
  {
    name: 'a probe of a leased proxy is ok and names the exit',
    async run(d) {
      const lease = await d.lease('session-1', { sticky: true });
      const result = await d.probe(lease.proxy);
      assert.equal(result.ok, true, `${result.fault ?? ''} ${result.reason ?? ''}`);
      assert.equal(result.fault, undefined);
      assert.ok(result.exitIp, 'the exit address');
    },
  },
  {
    name: 'a proxy hides its password in JSON, in inspect and in its redacted URL',
    async run(d) {
      const { proxy } = await d.lease('session-1', { sticky: true });
      const secret = proxy.password;
      if (secret === undefined) return;
      assert.ok(proxy.url().includes(encodeURIComponent(secret)));
      for (const text of [JSON.stringify(proxy), inspect(proxy), proxy.redactedUrl(), JSON.stringify({ ...proxy })]) {
        assert.ok(!text.includes(secret), `password shown in ${text}`);
      }
      assert.ok(proxy.redactedUrl().includes(':***@'));
    },
  },
  {
    name: 'rotate keeps the endpoint and changes the exit, with the capability',
    async run(d) {
      if (!d.supports('rotate') || !d.rotate) return;
      const a = await d.lease('session-1', { sticky: true });
      const b = await d.rotate(a);
      assert.equal(b.proxy.id, a.proxy.id);
      assert.equal(b.identity, 'session-1');
      assert.notEqual(b.proxy.exitIp, a.proxy.exitIp);
      assert.equal((await d.lease('session-1', { sticky: true })).proxy.exitIp, b.proxy.exitIp);
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/proxy.cases.json') });

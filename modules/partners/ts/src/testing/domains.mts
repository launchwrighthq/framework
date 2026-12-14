// The contract suite of the driver kind `partners.domains`. A subject names a hostname that walks to
// live, a hostname that the provider refuses, a zone for a driver with the `zone` capability, the
// refs of a domain to release, and the credential that no error may show. A real driver answers
// from recorded HTTP.
import assert from 'node:assert/strict';
import type { Driver } from '@launchwrighthq/kernel';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { DOMAINS_CAPABILITIES, DOMAINS_SPEC_VERSION, type DomainKind, type DomainReading, type DomainRefs, type DomainsDriver } from '../drivers/domains/contract.mts';

export interface DomainsSubject extends Driver {
  driver: DomainsDriver;
  hostname: string;
  refused: string;
  zone: string;
  /** The refs of a hostname that the provider holds. */
  held: DomainRefs;
  credential: string;
}

/** A subject of a driver. */
export function domainsSubject(driver: DomainsDriver, cases: Omit<DomainsSubject, keyof Driver | 'driver'>): DomainsSubject {
  return { name: driver.name, specVersion: driver.specVersion, capabilities: driver.capabilities, supports: (cap) => driver.supports(cap), driver, ...cases };
}

/** The states of `steps` advances of one domain, each step with the refs of the one before. */
async function walk(driver: DomainsDriver, hostname: string, kind: DomainKind, steps: number): Promise<DomainReading[]> {
  const out: DomainReading[] = [];
  let refs: DomainRefs = {};
  for (let i = 0; i < steps; i += 1) {
    const reading = await driver.advance({ hostname, kind, refs });
    out.push(reading);
    refs = reading.refs;
  }
  return out;
}

export const domainsContract = defineContract<DomainsSubject>('partners.domains', DOMAINS_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(s) {
      for (const cap of s.driver.capabilities) assert.ok((DOMAINS_CAPABILITIES as readonly string[]).includes(cap), `unknown capability ${cap}`);
    },
  },
  {
    name: 'setup gives the CNAME target while partner hostnames are on',
    async run(s) {
      const setup = await s.driver.setup();
      assert.equal(setup.enabled, true);
      assert.ok((setup.cnameTarget ?? '').length > 0);
      assert.equal(setup.reason, null);
    },
  },
  {
    name: 'advance walks a hostname over pending_cname and pending_cert to live and keeps its refs',
    async run(s) {
      const readings = await walk(s.driver, s.hostname, 'cname', 3);
      assert.deepEqual(
        readings.map((r) => r.state),
        ['pending_cname', 'pending_cert', 'live'],
      );
      const live = readings[2] as DomainReading;
      assert.deepEqual([live.verification, live.tls, live.error], ['active', 'active', null]);
      assert.ok(Object.keys(live.refs).length > 0);
      for (const [key, value] of Object.entries(readings[0]?.refs ?? {})) assert.equal(live.refs[key], value, `ref ${key} changed`);
    },
  },
  {
    name: 'advance walks a zone over pending_zone to live, or rejects without the zone capability',
    async run(s) {
      if (!s.driver.supports('zone')) {
        await assert.rejects(s.driver.advance({ hostname: s.zone, kind: 'zone', refs: {} }), (err: unknown) => err instanceof LaunchwrightError && err.code === 'partners.domains.unsupported');
        return;
      }
      const [pending, live] = await walk(s.driver, s.zone, 'zone', 2);
      assert.equal(pending?.state, 'pending_zone');
      assert.ok((pending?.nameServers.length ?? 0) > 0);
      assert.deepEqual([live?.state, live?.tls], ['live', 'active']);
    },
  },
  {
    name: 'a refused hostname rejects with a partners.domains code and no credential',
    async run(s) {
      await assert.rejects(s.driver.advance({ hostname: s.refused, kind: 'cname', refs: {} }), (err: unknown) => {
        assert.ok(err instanceof LaunchwrightError && err.code.startsWith('partners.domains.'), `code ${(err as { code?: string }).code}`);
        assert.ok(!err.message.includes(s.credential) && !JSON.stringify(err.context).includes(s.credential));
        return true;
      });
    },
  },
  {
    name: 'release removes what the driver made, and a second release is no error',
    async run(s) {
      const domain = { hostname: s.hostname, kind: 'cname' as const, refs: s.held };
      await s.driver.release(domain);
      await s.driver.release(domain);
    },
  },
]);

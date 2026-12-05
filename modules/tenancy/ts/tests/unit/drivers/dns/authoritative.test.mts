import { createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { AuthoritativeDnsLookup, type DirectQuery, DnsManager, type DnsRecordType, TENANCY_FETCH } from '../../../../src/index.mts';
import { dohStub } from '../../../support/doh-stub.mts';

/** A direct question that records each call and answers from `table` (`<name>|<type>`). */
function directFrom(table: Record<string, string[]>): DirectQuery & { calls: Array<{ servers: readonly string[]; name: string; type: DnsRecordType }> } {
  const calls: Array<{ servers: readonly string[]; name: string; type: DnsRecordType }> = [];
  const fn: DirectQuery = async (servers, name, type) => {
    calls.push({ servers, name, type });
    return table[`${name}|${type}`] ?? [];
  };
  return Object.assign(fn, { calls });
}

describe('AuthoritativeDnsLookup', () => {
  it('asks the name servers of the parent zone for a record that DoH does not have yet', async () => {
    const direct = directFrom({ '_lw-verify.new.example.test|TXT': ['lw-verify=fresh'] });
    const d = new AuthoritativeDnsLookup({}, { fetch: dohStub().fetch, direct });
    expect(await d.txt('_lw-verify.new.example.test')).toEqual(['lw-verify=fresh']);
    expect(direct.calls).toEqual([{ servers: ['192.0.2.53'], name: '_lw-verify.new.example.test', type: 'TXT' }]);
    expect(d.lastFallback).toBeUndefined();
  });

  it('gives the DoH answer and keeps the reason when the name servers do not answer', async () => {
    const direct: DirectQuery = async () => {
      throw Object.assign(new Error('queryTxt ETIMEOUT'), { code: 'ETIMEOUT' });
    };
    const d = new AuthoritativeDnsLookup({}, { fetch: dohStub().fetch, direct });
    expect(await d.txt('_lw-verify.one.example.test')).toEqual(['lw-verify=token-one']);
    expect(d.lastFallback).toEqual({ name: '_lw-verify.one.example.test', type: 'TXT', reason: 'queryTxt ETIMEOUT' });
  });

  it('gives the DoH answer when no level of the name has a name server', async () => {
    const direct = directFrom({});
    const d = new AuthoritativeDnsLookup({}, { fetch: dohStub().fetch, direct });
    expect(await d.records('host.other.test', 'A')).toEqual([]);
    expect(direct.calls).toEqual([]);
    expect(d.lastFallback).toMatchObject({ reason: 'no name server address' });
  });

  it('is built by the DnsManager with the fetch of TENANCY_FETCH', async () => {
    const app = createApp({ providers: [], config: {} });
    const stub = dohStub();
    app.instance(TENANCY_FETCH, stub.fetch);
    const d = new DnsManager({ default: 'authoritative', drivers: { authoritative: {} } }, app).driver() as AuthoritativeDnsLookup;
    expect(await d.nameServers('a.b.example.test')).toEqual(['ns1.example.test']);
    expect(stub.requests.map((r) => new URL(r.url).searchParams.get('name'))).toEqual(['a.b.example.test', 'b.example.test', 'example.test']);
  });
});

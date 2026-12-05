// The contract suites of the tenancy driver kinds `dns` and `resolver`. The case names are in
// fixtures/contract/dns.cases.json and fixtures/contract/resolver.cases.json.
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { DNS_SPEC_VERSION, type DnsLookup } from '../drivers/dns/contract.mts';
import { RESOLVER_SPEC_VERSION, type TenantHint, type TenantResolver } from '../drivers/resolver/contract.mts';
import { isHostname, TENANT_SLUG, UUID } from '../services/names.mts';

/**
 * The DNS world of the contract suite, as config of the `fake` driver. A real driver runs the
 * suite against recorded answers for the same names:
 * - `empty.example.test` exists with no TXT record (NOERROR, no answer).
 * - `missing.example.test` does not exist (NXDOMAIN).
 * - `broken.example.test` fails (SERVFAIL).
 * - `example.test` has an MX and its name server `ns1.example.test`; `www.example.test` has A and
 *   AAAA; `alias.example.test` is a CNAME.
 */
export const DNS_SEED = {
  records: {
    '_lw-verify.one.example.test': ['lw-verify=token-one'],
    '_lw-verify.two.example.test': ['lw-verify=token-two', 'v=spf1 -all'],
    '_lw-verify.split.example.test': ['lw-verify=split-joined-value'],
  },
  typed: {
    'example.test': { MX: ['10 mail.example.test'], NS: ['ns1.example.test'] },
    'www.example.test': { A: ['192.0.2.10'], AAAA: ['2001:db8::10'] },
    'alias.example.test': { CNAME: ['www.example.test'] },
  },
  failing: ['broken.example.test'],
};

/** The contract suite of the `dns` driver kind. Every DNS driver must pass it. */
export const dnsContract = defineContract<DnsLookup>('dns', DNS_SPEC_VERSION, [
  {
    name: 'txt gives the value of a name with one TXT record',
    async run(d) {
      expect(await d.txt('_lw-verify.one.example.test')).toEqual(['lw-verify=token-one']);
    },
  },
  {
    name: 'txt gives every value of a name with two TXT records',
    async run(d) {
      expect((await d.txt('_lw-verify.two.example.test')).sort()).toEqual(['lw-verify=token-two', 'v=spf1 -all']);
    },
  },
  {
    name: 'txt joins a value that DNS splits into strings',
    async run(d) {
      expect(await d.txt('_lw-verify.split.example.test')).toEqual(['lw-verify=split-joined-value']);
    },
  },
  {
    name: 'txt reads a name in upper case or with a trailing dot as the same name',
    async run(d) {
      expect(await d.txt('_LW-VERIFY.One.Example.TEST.')).toEqual(['lw-verify=token-one']);
    },
  },
  {
    name: 'txt gives [] for a name with no TXT record and for a name that does not exist',
    async run(d) {
      expect(await d.txt('empty.example.test')).toEqual([]);
      expect(await d.txt('missing.example.test')).toEqual([]);
    },
  },
  {
    name: 'txt rejects with tenancy.dns.lookup when the lookup fails',
    async run(d) {
      const err = await d.txt('broken.example.test').then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(LaunchwrightError);
      expect((err as LaunchwrightError).code).toBe('tenancy.dns.lookup');
    },
  },
  {
    name: 'records gives the A and AAAA addresses of a name',
    async run(d) {
      expect(await d.records('WWW.example.test.', 'A')).toEqual(DNS_SEED.typed['www.example.test'].A);
      expect(await d.records('www.example.test', 'AAAA')).toEqual(DNS_SEED.typed['www.example.test'].AAAA);
    },
  },
  {
    name: 'records gives MX, NS and CNAME host names in lower case without the trailing dot',
    async run(d) {
      expect(await d.records('example.test', 'MX')).toEqual(DNS_SEED.typed['example.test'].MX);
      expect(await d.records('example.test', 'NS')).toEqual(DNS_SEED.typed['example.test'].NS);
      expect(await d.records('alias.example.test', 'CNAME')).toEqual(DNS_SEED.typed['alias.example.test'].CNAME);
    },
  },
  {
    name: 'records gives the TXT values that txt gives',
    async run(d) {
      expect(await d.records('_lw-verify.one.example.test', 'TXT')).toEqual(await d.txt('_lw-verify.one.example.test'));
    },
  },
  {
    name: 'records gives [] for a missing name and for a type that the name lacks',
    async run(d) {
      expect(await d.records('missing.example.test', 'A')).toEqual([]);
      expect(await d.records('www.example.test', 'MX')).toEqual([]);
    },
  },
  {
    name: 'records rejects with tenancy.dns.lookup when the lookup fails',
    async run(d) {
      await expect(d.records('broken.example.test', 'A')).rejects.toMatchObject({ code: 'tenancy.dns.lookup' });
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/dns.cases.json') });

/** Requests of many shapes: subdomains, paths, a custom domain, IP hosts, odd case, ports. */
export const RESOLVER_URLS = [
  'https://acme.example.test/',
  'https://example.test/t/acme/page',
  'https://www.example.test/',
  'https://shop.customer.test/cart?x=1',
  'https://SHOP.Customer.TEST./',
  'https://a.b.example.test/t/',
  'https://example.test/t/Not_A_Slug',
  'http://localhost:3000/',
  'http://127.0.0.1/',
  'http://[::1]:8080/x',
];

function request(url: string, headers: Record<string, string> = {}): Request {
  return new Request(url, { method: 'POST', headers, body: 'body' });
}

function checkHint(h: TenantHint | null): void {
  if (h === null) return;
  switch (h.by) {
    case 'id':
      expect(h.id).toMatch(UUID);
      break;
    case 'slug':
      expect(h.slug).toMatch(TENANT_SLUG);
      break;
    case 'host':
      expect(isHostname(h.host)).toBe(true);
      expect(h.host).toBe(h.host.toLowerCase());
      break;
    default:
      throw new Error(`A hint has an unknown kind: ${JSON.stringify(h)}`);
  }
}

/** The contract suite of the `resolver` driver kind. Every tenant resolver must pass it. */
export const resolverContract = defineContract<TenantResolver>('resolver', RESOLVER_SPEC_VERSION, [
  {
    name: 'resolve gives null or a well-formed hint for every request, and never throws',
    run(d) {
      for (const url of RESOLVER_URLS) {
        for (const trusted of [false, true]) checkHint(d.resolve({ req: request(url), trusted }));
      }
    },
  },
  {
    name: 'resolve gives the same hint for the same request and never reads the body',
    run(d) {
      for (const url of RESOLVER_URLS) {
        const req = request(url, { 'x-tenant': 'acme' });
        const first = d.resolve({ req, trusted: true });
        expect(d.resolve({ req, trusted: true })).toEqual(first);
        expect(req.bodyUsed).toBe(false);
      }
    },
  },
  {
    name: 'a tenant header from a caller that is not trusted has no effect',
    run(d) {
      for (const url of RESOLVER_URLS) {
        const plain = d.resolve({ req: request(url), trusted: false });
        for (const value of ['acme', '0190f0f0-0000-7000-8000-00000000000a']) {
          expect(d.resolve({ req: request(url, { 'x-tenant': value }), trusted: false })).toEqual(plain);
        }
      }
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/resolver.cases.json') });

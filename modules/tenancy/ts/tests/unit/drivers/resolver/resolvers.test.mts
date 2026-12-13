import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { describe, expect, it } from 'vitest';
import { HeaderTenantResolver, HostTenantResolver, PathTenantResolver, SingleTenantResolver } from '../../../../src/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';

const req = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

describe('HostTenantResolver', () => {
  const host = new HostTenantResolver({ baseDomains: ['Example.com.'], reserved: ['www', 'api'] });

  it('reads the slug from a subdomain of a base domain', () => {
    expect(host.resolve({ req: req('https://acme.example.com/x'), trusted: false })).toEqual({ by: 'slug', slug: 'acme' });
    expect(host.resolve({ req: req('https://ACME.example.com:8443/'), trusted: false })).toEqual({ by: 'slug', slug: 'acme' });
  });

  it('gives null for the base domain, a reserved subdomain and a deeper subdomain', () => {
    for (const url of ['https://example.com/', 'https://www.example.com/', 'https://api.example.com/', 'https://a.b.example.com/']) {
      expect(host.resolve({ req: req(url), trusted: false })).toBeNull();
    }
  });

  it('gives a custom domain hint for another hostname, and null for an IP or localhost', () => {
    expect(host.resolve({ req: req('https://Shop.Customer.org./'), trusted: false })).toEqual({ by: 'host', host: 'shop.customer.org' });
    for (const url of ['http://localhost:3000/', 'http://10.0.0.1/', 'http://[::1]/']) {
      expect(host.resolve({ req: req(url), trusted: false })).toBeNull();
    }
  });

  it('reads the forwarded host of the input before the host of the URL', () => {
    const behindEdge = req('http://origin.internal/x');
    expect(host.resolve({ req: behindEdge, trusted: false, host: 'Acme.example.com:443' })).toEqual({ by: 'slug', slug: 'acme' });
    expect(host.resolve({ req: behindEdge, trusted: false, host: 'shop.customer.org' })).toEqual({ by: 'host', host: 'shop.customer.org' });
    expect(host.resolve({ req: behindEdge, trusted: false })).toEqual({ by: 'host', host: 'origin.internal' });
  });

  it('gives null for another hostname when custom domains are off', () => {
    const r = new HostTenantResolver({ baseDomains: ['example.com'], customDomains: false });
    expect(r.resolve({ req: req('https://shop.customer.org/'), trusted: false })).toBeNull();
  });

  it('refuses a base domain that is not a hostname', () => {
    expect(() => new HostTenantResolver({ baseDomains: ['localhost'] })).toThrow();
  });

  it('gives the slug of a fixed host before the base domains, localhost included', () => {
    const r = new HostTenantResolver({ baseDomains: ['example.com'], hosts: { 'Console.Example.com': 'platform', localhost: 'platform' } });
    expect(r.resolve({ req: req('https://console.example.com:8443/'), trusted: false })).toEqual({ by: 'slug', slug: 'platform' });
    expect(r.resolve({ req: req('http://localhost:5174/'), trusted: false })).toEqual({ by: 'slug', slug: 'platform' });
    expect(r.resolve({ req: req('https://acme.example.com/'), trusted: false })).toEqual({ by: 'slug', slug: 'acme' });
  });

  it('refuses a fixed host whose value is not a tenant slug', () => {
    expect(() => new HostTenantResolver({ hosts: { 'console.example.com': 'Not A Slug' } })).toThrow();
  });
});

describe('HeaderTenantResolver', () => {
  const header = new HeaderTenantResolver();

  it('reads a tenant id or a slug from X-Tenant of a trusted caller', () => {
    expect(header.resolve({ req: req('https://x.test/', { 'X-Tenant': TENANT.toUpperCase() }), trusted: true })).toEqual({ by: 'id', id: TENANT });
    expect(header.resolve({ req: req('https://x.test/', { 'x-tenant': ' acme ' }), trusted: true })).toEqual({ by: 'slug', slug: 'acme' });
  });

  it('ignores the header of a caller that is not trusted', () => {
    expect(header.resolve({ req: req('https://x.test/', { 'x-tenant': 'acme' }), trusted: false })).toBeNull();
  });

  it('gives null for a value that is not an id or a slug, and for no header', () => {
    expect(header.resolve({ req: req('https://x.test/', { 'x-tenant': 'not a slug' }), trusted: true })).toBeNull();
    expect(header.resolve({ req: req('https://x.test/'), trusted: true })).toBeNull();
  });

  it('reads the header that config names', () => {
    const r = new HeaderTenantResolver({ name: 'x-org' });
    expect(r.resolve({ req: req('https://x.test/', { 'x-org': 'acme', 'x-tenant': 'other' }), trusted: true })).toEqual({ by: 'slug', slug: 'acme' });
  });
});

describe('PathTenantResolver', () => {
  it('reads the slug after the prefix', () => {
    const path = new PathTenantResolver();
    expect(path.resolve({ req: req('https://x.test/t/acme'), trusted: false })).toEqual({ by: 'slug', slug: 'acme' });
    expect(path.resolve({ req: req('https://x.test/t/acme/orders/1?x=1'), trusted: false })).toEqual({ by: 'slug', slug: 'acme' });
  });

  it('gives null for another path or a bad slug', () => {
    const path = new PathTenantResolver();
    for (const url of ['https://x.test/', 'https://x.test/t', 'https://x.test/t/', 'https://x.test/tx/acme', 'https://x.test/t/Bad_Slug']) {
      expect(path.resolve({ req: req(url), trusted: false })).toBeNull();
    }
  });

  it('uses the prefix of config and refuses a bad prefix', () => {
    const path = new PathTenantResolver({ prefix: '/org' });
    expect(path.resolve({ req: req('https://x.test/org/acme'), trusted: false })).toEqual({ by: 'slug', slug: 'acme' });
    expect(() => new PathTenantResolver({ prefix: 'org/' })).toThrow();
  });
});

describe('SingleTenantResolver', () => {
  it('gives the default tenant, or the tenant of config', () => {
    expect(new SingleTenantResolver().resolve()).toEqual({ by: 'id', id: DEFAULT_TENANT_ID });
    expect(new SingleTenantResolver({ tenantId: TENANT }).resolve()).toEqual({ by: 'id', id: TENANT });
  });
});

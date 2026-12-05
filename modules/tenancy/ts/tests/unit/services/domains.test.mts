import { eq } from 'drizzle-orm';
import { createLogger } from '../../support/logger.mts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DomainOptions, DomainService, domains, FakeDnsLookup, recheckDomains, TenantService } from '../../../src/index.mts';
import { SYSTEM, type TestWorld, world } from '../../support/world.mts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let w: TestWorld;
let dns: FakeDnsLookup;
let clock: Date;
let changes: ReturnType<typeof vi.fn<() => void>>;
let a: string;
let b: string;

function service(opts: Partial<DomainOptions> = {}): DomainService {
  return new DomainService(
    w.db,
    w.rbac,
    () => dns,
    { reserved: ['example.com'], recheckEveryMs: DAY, pendingTtlMs: 7 * DAY, maxPerTenant: 3, now: () => clock, ...opts },
    changes,
  );
}

/** Publishes the TXT record of a domain in the fake DNS. */
function publish(record: { name: string; value: string }): void {
  dns.set(record.name, [record.value]);
}

beforeEach(async () => {
  w = await world();
  dns = new FakeDnsLookup();
  clock = new Date('2026-11-11T10:00:00Z');
  changes = vi.fn<() => void>();
  const tenantsSvc = new TenantService(w.db, w.rbac);
  a = (await tenantsSvc.create(SYSTEM, { slug: 'acme', name: 'Acme' })).id;
  b = (await tenantsSvc.create(SYSTEM, { slug: 'beta', name: 'Beta' })).id;
});

afterEach(async () => {
  await w.db.close();
});

describe('DomainService.add', () => {
  it('adds a pending domain and gives the TXT record to create', async () => {
    const { domain, record } = await service().add(SYSTEM, a, 'Shop.Acme.ORG.');
    expect(domain).toMatchObject({ tenantId: a, hostname: 'shop.acme.org', state: 'pending', checkedAt: null, verifiedAt: null });
    expect(domain.verificationToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(record).toEqual({ type: 'TXT', name: '_lw-verify.shop.acme.org', value: `lw-verify=${domain.verificationToken}` });
  });

  it('refuses a bad hostname, a reserved one, a second add and more than the limit', async () => {
    const s = service();
    for (const h of ['localhost', '10.0.0.1', 'bad_host.org', '_lw-verify.acme.org', 'a..b']) {
      await expect(s.add(SYSTEM, a, h)).rejects.toMatchObject({ code: 'tenancy.domain.invalid' });
    }
    await expect(s.add(SYSTEM, a, 'example.com')).rejects.toMatchObject({ code: 'tenancy.domain.reserved' });
    await expect(s.add(SYSTEM, a, 'acme.example.com')).rejects.toMatchObject({ code: 'tenancy.domain.reserved' });
    await s.add(SYSTEM, a, 'one.acme.org');
    await expect(s.add(SYSTEM, a, 'ONE.acme.org')).rejects.toMatchObject({ code: 'tenancy.domain.exists' });
    await s.add(SYSTEM, a, 'two.acme.org');
    await s.add(SYSTEM, a, 'three.acme.org');
    await expect(s.add(SYSTEM, a, 'four.acme.org')).rejects.toMatchObject({ code: 'tenancy.domain.limit' });
    await expect(s.add(SYSTEM, '0190f0f0-0000-7000-8000-0000000000ff', 'x.acme.org')).rejects.toMatchObject({ code: 'tenancy.tenant.unknown' });
  });

  it('refuses a public suffix, also a private one, and takes a name under it', async () => {
    const s = service();
    for (const h of ['co.uk', 'github.io', 'Pages.Dev.']) {
      await expect(s.add(SYSTEM, a, h)).rejects.toMatchObject({ code: 'tenancy.domain.public_suffix' });
    }
    expect((await s.add(SYSTEM, a, 'acme.github.io')).domain.hostname).toBe('acme.github.io');
  });

  it('needs tenancy.domains in the tenant of the domain', async () => {
    const admin = await w.member('admin', a, ['tenancy.domains']);
    const s = service();
    await s.add(admin, a, 'shop.acme.org');
    await expect(s.add(admin, b, 'shop.beta.org')).rejects.toMatchObject({ code: 'tenancy.denied', context: { permission: 'tenancy.domains', tenantId: b } });
  });
});

describe('tenant isolation of domains', () => {
  it('lists, checks and removes only the domains of the tenant', async () => {
    const s = service();
    const ofA = (await s.add(SYSTEM, a, 'shop.acme.org')).domain;
    await s.add(SYSTEM, b, 'shop.beta.org');
    expect((await s.list(SYSTEM, a)).map((d) => d.hostname)).toEqual(['shop.acme.org']);
    await expect(s.remove(SYSTEM, b, ofA.id)).rejects.toMatchObject({ code: 'tenancy.domain.unknown' });
    await expect(s.verify(SYSTEM, b, ofA.id)).rejects.toMatchObject({ code: 'tenancy.domain.unknown' });
    await s.remove(SYSTEM, a, ofA.id);
    expect(await s.list(SYSTEM, a)).toEqual([]);
    expect(changes).toHaveBeenCalledTimes(1);
  });
});

describe('DomainService.check', () => {
  it('verifies a domain when the TXT record has the token, and only then resolves its tenant', async () => {
    const s = service();
    const { domain, record } = await s.add(SYSTEM, a, 'shop.acme.org');
    expect(await s.check(domain.id)).toMatchObject({ outcome: 'pending', domain: { state: 'pending', checkedAt: clock } });
    expect(await s.tenantOf('shop.acme.org')).toBeUndefined();

    dns.set(record.name, ['lw-verify=wrong-token', 'v=spf1 -all']);
    expect((await s.check(domain.id)).outcome).toBe('pending');

    dns.set(record.name, ['v=spf1 -all', ` ${record.value} `]);
    const result = await s.verify(SYSTEM, a, domain.id);
    expect(result).toMatchObject({ outcome: 'verified', domain: { state: 'verified', verifiedAt: clock, checkedAt: clock } });
    expect(await s.tenantOf('SHOP.acme.org.')).toBe(a);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(dns.lookups).toContain('_lw-verify.shop.acme.org');
  });

  it('fails a pending domain after the pending time, and a verified domain whose record is gone', async () => {
    const s = service();
    const { domain, record } = await s.add(SYSTEM, a, 'shop.acme.org');
    clock = new Date(clock.getTime() + 7 * DAY);
    expect((await s.check(domain.id)).outcome).toBe('failed');

    publish(record);
    const verified = await s.check(domain.id);
    expect(verified.outcome).toBe('verified');
    const firstVerified = verified.domain.verifiedAt;
    clock = new Date(clock.getTime() + HOUR);
    expect((await s.check(domain.id)).domain.verifiedAt).toEqual(firstVerified);

    dns.set(record.name, []);
    expect(await s.check(domain.id)).toMatchObject({ outcome: 'failed', domain: { state: 'failed' } });
    expect(await s.tenantOf('shop.acme.org')).toBeUndefined();
  });

  it('gives taken when another tenant has the hostname verified', async () => {
    const s = service();
    const ofA = await s.add(SYSTEM, a, 'shop.shared.org');
    const ofB = await s.add(SYSTEM, b, 'shop.shared.org');
    dns.set(ofA.record.name, [ofA.record.value, ofB.record.value]);
    expect((await s.check(ofA.domain.id)).outcome).toBe('verified');
    expect(await s.check(ofB.domain.id)).toMatchObject({ outcome: 'taken', domain: { state: 'failed' } });
    expect(await s.tenantOf('shop.shared.org')).toBe(a);
  });

  it('changes nothing and throws tenancy.dns.lookup when the lookup fails', async () => {
    const s = service();
    const { domain, record } = await s.add(SYSTEM, a, 'shop.acme.org');
    dns.fail(record.name);
    await expect(s.check(domain.id)).rejects.toMatchObject({ code: 'tenancy.dns.lookup' });
    const [row] = await w.db.select().from(domains).where(eq(domains.id, domain.id));
    expect(row).toMatchObject({ state: 'pending', checkedAt: null });
  });
});

describe('recheckDomains', () => {
  it('checks pending domains and stale verified or failed domains, and counts lookup failures', async () => {
    const s = service();
    const fresh = await s.add(SYSTEM, a, 'fresh.acme.org');
    const stale = await s.add(SYSTEM, a, 'stale.acme.org');
    const broken = await s.add(SYSTEM, b, 'broken.beta.org');
    publish(fresh.record);
    publish(stale.record);
    await s.check(fresh.domain.id);
    await s.check(stale.domain.id);
    // Only the pending domain is due now.
    expect((await s.due(10)).map((d) => d.hostname)).toEqual(['broken.beta.org']);

    clock = new Date(clock.getTime() + DAY + 1);
    dns.set(stale.record.name, []);
    dns.fail(broken.record.name);
    const log = createLogger();
    const summary = await recheckDomains(s, { limit: 10, log: log.logger });
    expect(summary).toEqual({ checked: 2, errors: 1, verified: 1, pending: 0, failed: 1, taken: 0 });
    expect(log.lines.map((l) => l.message)).toEqual(
      expect.arrayContaining(['tenancy: custom domain DNS lookup failed', 'tenancy: custom domain state changed']),
    );
    expect(await s.tenantOf('stale.acme.org')).toBeUndefined();
    expect(await s.tenantOf('fresh.acme.org')).toBe(a);
  });

  it('stops on an error that is not a lookup failure', async () => {
    const boom = new Error('database gone');
    const fake = { due: async () => [{ id: 'x', hostname: 'h', state: 'pending' as const }], check: async () => Promise.reject(boom) };
    await expect(recheckDomains(fake as never)).rejects.toBe(boom);
  });
});

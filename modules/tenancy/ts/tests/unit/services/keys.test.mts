import { describe, expect, it } from 'vitest';
import { parseTenantKey, tenantKey, tenantKeyPrefix } from '../../../src/index.mts';

const TENANT = '0190F0F0-0000-7000-8000-00000000000A';

describe('tenantKey', () => {
  it('prefixes a key with the tenant id in lower case', () => {
    expect(tenantKey(TENANT, 'MAILGUN_API_KEY')).toBe('tenant.0190f0f0-0000-7000-8000-00000000000a.MAILGUN_API_KEY');
    expect(tenantKey(TENANT, 'mail.from')).toBe('tenant.0190f0f0-0000-7000-8000-00000000000a.mail.from');
    expect(tenantKeyPrefix(TENANT)).toBe('tenant.0190f0f0-0000-7000-8000-00000000000a.');
  });

  it('refuses a tenant id that is not a UUID and a key with other characters', () => {
    expect(() => tenantKey('acme', 'KEY')).toThrow(expect.objectContaining({ code: 'tenancy.key.tenant' }));
    for (const key of ['', 'a/b', 'a b', '.hidden', 'ключ']) {
      expect(() => tenantKey(TENANT, key)).toThrow(expect.objectContaining({ code: 'tenancy.key.invalid' }));
    }
  });

  it('parses a tenant key back, and gives undefined for another key', () => {
    expect(parseTenantKey(tenantKey(TENANT, 'mail.from'))).toEqual({ tenantId: '0190f0f0-0000-7000-8000-00000000000a', key: 'mail.from' });
    expect(parseTenantKey('MAILGUN_API_KEY')).toBeUndefined();
  });
});

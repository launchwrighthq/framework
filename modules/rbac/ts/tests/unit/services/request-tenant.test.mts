import { TENANT_SCOPE, tenantScope } from '@launchwrighthq/db';
import { type Container, createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { requestTenant } from '../../../src/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';

const requestOf = (bind: (container: Container) => void): { container: Container } => {
  const container = createContainer();
  bind(container);
  return { container };
};

describe('requestTenant', () => {
  it('gives the tenant that the host of the request bound', () => {
    expect(requestTenant(requestOf((c) => c.instance(TENANT_SCOPE, tenantScope(TENANT))))).toBe(TENANT);
  });

  it('gives undefined when the scope has no tenant', () => {
    const noTenant = requestOf((c) =>
      c.singleton(TENANT_SCOPE, () => {
        throw new LaunchwrightError('db.tenant.missing', 'No tenant.');
      }),
    );
    expect(requestTenant(noTenant)).toBeUndefined();
  });

  it('gives undefined in an app without a tenant scope', () => {
    expect(requestTenant(requestOf(() => undefined))).toBeUndefined();
  });

  it('lets every other error of the scope go up', () => {
    const broken = requestOf((c) =>
      c.singleton(TENANT_SCOPE, () => {
        throw new LaunchwrightError('test.broken', 'The scope failed.');
      }),
    );
    expect(() => requestTenant(broken)).toThrow(expect.objectContaining({ code: 'test.broken' }));
  });
});

import { auditProvider } from '@launchwrighthq/audit';
import { dbProvider } from '@launchwrighthq/db';
import { HTTP_GUARDS, HTTP_MIDDLEWARE, httpProvider } from '@launchwrighthq/http';
import { BootError, createApp } from '@launchwrighthq/kernel';
import { rbacProvider } from '@launchwrighthq/rbac';
import { describe, expect, it } from 'vitest';
import { API_KEYS, apiKeyGuard, apiProvider, IDEMPOTENCY, OAUTH } from '../../src/index.mts';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { quiet } from '../support/api.mts';

const providers = [dbProvider, httpProvider, fixedSizingProvider, rbacProvider, auditProvider, apiProvider];

describe('apiProvider', () => {
  it('binds the services, the api-key guard and the version gate', async () => {
    const app = createApp({ providers, config: { db: { driver: 'pglite' } }, logger: quiet });
    await app.boot();
    expect(app.get(API_KEYS)).toBeDefined();
    expect(app.get(IDEMPOTENCY)).toBeDefined();
    expect(app.get(OAUTH)).toBeDefined();
    expect(app.get(HTTP_GUARDS)).toContain(apiKeyGuard);
    expect(app.get(HTTP_MIDDLEWARE)).toHaveLength(1);
    await app.shutdown();
  });

  it('fails boot with a BootError that names a bad key', () => {
    const make = (api: unknown) => () => createApp({ providers, config: { db: { driver: 'pglite' }, api }, env: 'local', logger: quiet });
    expect(make({ versions: { v1: { status: 'gone' } } })).toThrow(BootError);
    expect(make({ versions: { v1: { status: 'gone' } } })).toThrow(/api\.versions\.v1\.status/);
    expect(make({ versions: { v1: { status: 'deprecated', sunset: 'soon' } } })).toThrow(/api\.versions\.v1\.sunset/);
    expect(make({ baseUrl: 'not a url' })).toThrow(/api\.baseUrl/);
    expect(make({ idempotency: { ttlHours: 0 } })).toThrow(/api\.idempotency\.ttlHours/);
  });

  it('refuses an OAuth token prefix that is not url-safe or that the key prefix claims', () => {
    const make = (api: unknown) => () => createApp({ providers, config: { db: { driver: 'pglite' }, api }, env: 'local', logger: quiet });
    expect(make({ oauth: { tokenPrefixes: { access: 'rm oat_' } } })).toThrow(/api\.oauth\.tokenPrefixes\.access/);
    expect(make({ oauth: { tokenPrefixes: { refresh: 'rm_ort' } } })).toThrow(/api\.oauth\.tokenPrefixes\.refresh/);
    expect(make({ keys: { prefix: 'rm_' }, oauth: { tokenPrefixes: { access: 'rm_oat_' } } })).toThrow(/api\.oauth\.tokenPrefixes\.access.*keys\.prefix/);
  });

  it('refuses api.mcp.version with a message that names the stamp', () => {
    const make = () => createApp({ providers, config: { db: { driver: 'pglite' }, api: { mcp: { version: '2.0.0' } } }, env: 'local', logger: quiet });
    expect(make).toThrow(BootError);
    expect(make).toThrow(/api\.mcp\.version.*config section stamp/);
  });

  it('needs the rbac and audit providers', () => {
    expect(() => createApp({ providers: [dbProvider, httpProvider, apiProvider], config: { db: { driver: 'pglite' } }, logger: quiet })).toThrow(
      expect.objectContaining({ code: 'kernel.provider.missing' }),
    );
  });
});

import { buildSnapshot, DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { BootError, createApp, setRedactLists } from '@launchwrighthq/kernel';
import { SEALED_BOX, secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { AUDIT, auditLog, auditProvider } from '../../src/index.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';

afterEach(() => {
  setRedactLists({});
});

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('auditProvider', () => {
  it('binds AUDIT on the db, and writes through the table map', async () => {
    const app = createApp({ providers: [dbProvider, auditProvider], config: { db: { driver: 'pglite', tables: { audit: { log: 'audit_rows' } } } } });
    await app.boot();
    expect(app.get(DB).tableName('audit', 'log')).toBe('audit_rows');
    await createTables(app.get(DB), [auditLog]);
    const entry = await app.get(AUDIT).record({
      actor: { userId: 'u1', tenantId: T1 },
      action: 'a.b',
      entity: 'e',
      entityId: '1',
      before: null,
      after: { x: 1 },
      tenantId: T1,
    });
    expect(entry.after).toEqual({ x: 1 });
    expect(app.bindings().find((b) => b.token === 'audit')).toMatchObject({ boundBy: 'audit', lifetime: 'singleton' });
    await app.shutdown();
  });

  it('records a redacted row in a process with secrets and no sealing key', async () => {
    const app = createApp({
      providers: [dbProvider, secretsProvider, auditProvider],
      config: {
        db: { driver: 'pglite' },
        secrets: { default: 'fake', sealed: { keys: { k2026: 'LW_TEST_AUDIT_NO_KEY' }, current: 'k2026' }, redact: { words: ['otp'] } },
      },
    });
    await app.boot();
    await createTables(app.get(DB), [auditLog]);
    const entry = await app.get(AUDIT).record({
      actor: { userId: 'u1', tenantId: T1 },
      action: 'a.b',
      entity: 'e',
      entityId: '1',
      before: null,
      after: { otp: '1', name: 'a' },
      tenantId: T1,
    });
    expect(entry.after).toEqual({ otp: '[redacted]', name: 'a' });
    expect(() => app.get(SEALED_BOX)).toThrow(expect.objectContaining({ code: 'secrets.sealed.key' }));
    await app.shutdown();
  });

  it('fails at boot with BootError when the db provider is missing', () => {
    let error: unknown;
    try {
      createApp({ providers: [auditProvider], config: {} });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'kernel.provider.missing', context: { module: 'audit', missing: 'db' } });
  });

  it('fails at boot with BootError that names a bad audit key and the env file', async () => {
    const error = await failure(
      (async () => createApp({ providers: [dbProvider, auditProvider], config: { db: { driver: 'pglite' }, audit: { maxLimit: 0 } }, env: 'production' }))(),
    );
    expect(error).toBeInstanceOf(BootError);
    expect((error as Error).message).toMatch(/audit\.maxLimit/);
    expect((error as Error).message).toMatch(/\.env\.production/);
  });

  it('puts the three indexes in the schema snapshot', () => {
    const [entry] = buildSnapshot([auditLog]).tables;
    expect(entry).toMatchObject({ module: 'audit', key: 'log', name: 'audit_log', tenantScoped: true });
    expect(entry?.indexes.map((i) => i.columns)).toEqual(
      expect.arrayContaining([['tenant_id'], ['tenant_id', 'at'], ['entity', 'entity_id'], ['actor_id', 'at']]),
    );
  });
});

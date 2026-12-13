// A file of its own: `table()` registers each table in the process, so the pair below is in every
// boot of this file. A framework table and a product table share the default name `audit_log`.
import { createApp } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { col, DB, dbProvider, table } from '../../src/index.mts';
import { createTables } from '../../src/testing/index.mts';

const auditLog = table('audit', 'log', { id: col.id(), action: col.text() });
const productAuditLog = table('app', 'audit_log', { id: col.id(), kind: col.text() });
const MAP = { audit: { log: 'audit_events' } };

const apps: Array<{ shutdown(): Promise<void> }> = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

describe('dbProvider', () => {
  it('boots with two tables of one default name under renameBy identity, and each query reaches its own table', async () => {
    const app = createApp({ providers: [dbProvider], config: { db: { driver: 'pglite', tables: MAP, renameBy: 'identity' } } });
    apps.push(app);
    await app.boot();
    const db = app.get(DB);
    await createTables(db, [auditLog, productAuditLog]);
    await db.insert(auditLog).values({ action: 'sign-in' });
    await db.insert(productAuditLog).values({ kind: 'mail' });
    const tables = await db.execute(sql`select tablename as name from pg_tables where schemaname = 'public' order by tablename`);
    expect(tables.rows).toEqual([{ name: 'audit_events' }, { name: 'audit_log' }]);
    expect(await db.select({ action: auditLog.action }).from(auditLog)).toEqual([{ action: 'sign-in' }]);
    expect(await db.select({ kind: productAuditLog.kind }).from(productAuditLog)).toEqual([{ kind: 'mail' }]);
    expect((await db.execute(sql`select action from audit_events`)).rows).toEqual([{ action: 'sign-in' }]);
    expect((await db.execute(sql`select kind from audit_log`)).rows).toEqual([{ kind: 'mail' }]);
  });

  it('fails at boot on the same pair and map under renameBy name', async () => {
    const app = createApp({ providers: [dbProvider], config: { db: { driver: 'pglite', tables: MAP } } });
    await expect(app.boot()).rejects.toMatchObject({
      code: 'db.table.ambiguous',
      message: 'Boot failed in module "db": Tables app.audit_log and audit.log share the default name audit_log. Rename the key of one table.',
    });
  });
});

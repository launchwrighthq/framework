// A table rename (a project renames audit.log; migrations, queries and the generated Python table use the new
// name), tenancy (a tenant-scoped query of tenant A never returns a row of tenant B) and a table extension (the project
// extends auth_users; both languages read the extension column).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { API_KEYS } from '@launchwrighthq/api';
import { auditLog } from '@launchwrighthq/audit';
import { DB, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { TENANTS } from '@launchwrighthq/tenancy';
import { appUsers } from '@playground/db/extend/auth';
import { notes } from '@playground/db/schema/notes';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Booted, bootPlayground, PLAYGROUND, request, SYSTEM, signedIn } from '../support/playground.mts';

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
});
afterAll(async () => booted?.app.shutdown());

describe('table names', () => {
  it('writes and reads audit rows in audit_events through the module queries', async () => {
    const { cookie } = await signedIn(booted.app, ['notes.write']);
    const csrf = 'd'.repeat(32);
    const res = await request(booted.hono, '/v1/notes', {
      method: 'POST',
      body: JSON.stringify({ title: 'audited' }),
      headers: { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${csrf}`, 'x-csrf-token': csrf },
    });
    expect(res.status).toBe(200);
    const db = booted.app.get(DB);
    const raw = (await db.execute(sql`select count(*)::int as n from audit_events where action = 'notes.write'`)) as { rows: Array<{ n: number }> };
    expect(raw.rows[0]?.n).toBeGreaterThanOrEqual(1);
    const viaModule = await db.select().from(auditLog).where(eq(auditLog.action, 'notes.write'));
    expect(viaModule.length).toBe(raw.rows[0]?.n);
  });
});

describe('tenancy', () => {
  it('never returns a row of tenant B to a query of tenant A', async () => {
    const tenants = booted.app.get(TENANTS);
    const a = await tenants.create(SYSTEM, { slug: 'tenant-a', name: 'A' });
    const b = await tenants.create(SYSTEM, { slug: 'tenant-b', name: 'B' });
    const db = booted.app.get(DB);
    await scopedQuery(db, notes, tenantScope(a.id)).insert([{ title: 'a1' }, { title: 'a2' }]);
    await scopedQuery(db, notes, tenantScope(b.id)).insert({ title: 'b1' });
    const ofA = (await scopedQuery(db, notes, tenantScope(a.id)).select()) as Array<{ tenantId: string; title: string }>;
    expect(ofA.map((r) => r.title).sort()).toEqual(['a1', 'a2']);
    expect(ofA.every((r) => r.tenantId === a.id)).toBe(true);
    expect(() => scopedQuery(db, notes, undefined as never)).toThrow(/tenant/);
    await expect(scopedQuery(db, notes, tenantScope(a.id)).insert({ title: 'x', tenantId: b.id })).rejects.toThrow(/tenant/);

    // Through the API: a key of tenant B on the host of tenant B sees only the rows of tenant B,
    // and a key of tenant A sees only the rows of tenant A.
    for (const [tenant, slug, titles] of [
      [b.id, 'tenant-b', ['b1']],
      [a.id, 'tenant-a', ['a1', 'a2']],
    ] as const) {
      const owner = await signedIn(booted.app, ['notes.read'], tenant);
      const { key } = await booted.app.get(API_KEYS).create({ userId: owner.userId, tenantId: tenant, via: 'session' }, { name: slug, scopes: ['notes.read'] });
      const res = await booted.hono.request(`https://${slug}.playground.test/v1/notes`, { headers: { authorization: `Bearer ${key}` } });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { items: Array<{ title: string }> }).items.map((i) => i.title).sort()).toEqual([...titles]);
    }
  });
});

describe('table extension', () => {
  it('reads the extension column of auth_users in TS', async () => {
    const { userId } = await signedIn(booted.app, []);
    const db = booted.app.get(DB);
    await db.update(appUsers).set({ nickname: 'Nick' }).where(eq(appUsers.id, userId));
    const [row] = await db.select({ nickname: appUsers.nickname }).from(appUsers).where(eq(appUsers.id, userId));
    expect(row?.nickname).toBe('Nick');
    const migration = await readFile(join(PLAYGROUND, 'packages/db/migrations/0000_init.sql'), 'utf8');
    expect(migration).toMatch(/"nickname" text/);
  });
});

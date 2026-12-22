// A table rename (a project renames audit.log; migrations, queries and the generated Python table use the new
// name), tenancy (a query of tenant A never returns a row of tenant B, and the seeded second tenant answers on its host) and a table extension (the project
// extends auth_users; both languages read the extension column).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { API_KEYS } from '@launchwrighthq/api';
import { auditLog } from '@launchwrighthq/audit';
import { asTenant, DB } from '@launchwrighthq/db';
import { TENANTS } from '@launchwrighthq/tenancy';
import { appUsers } from '@playground/db/extend/auth';
import { notes } from '@playground/db/schema/notes';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import seedTenants, { SECOND_TENANT, SECOND_TENANT_NOTE } from '../../packages/db/seeds/tenants.mts';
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
    await asTenant(a.id, () => db.insert(notes).values([{ title: 'a1' }, { title: 'a2' }]));
    await asTenant(b.id, () => db.insert(notes).values({ title: 'b1' }));
    const ofA = await asTenant(a.id, () => db.select().from(notes));
    expect(ofA.map((r) => r.title).sort()).toEqual(['a1', 'a2']);
    expect(ofA.every((r) => r.tenantId === a.id)).toBe(true);
    await expect((async () => db.select().from(notes))()).rejects.toMatchObject({ code: 'db.tenant.missing' });
    await expect(asTenant(a.id, () => db.insert(notes).values({ title: 'x', tenantId: b.id }))).rejects.toMatchObject({ code: 'db.tenant.mismatch' });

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

describe('the seeded second tenant', () => {
  it('answers on its own host with its own notes, also after a second seed run', async () => {
    const db = booted.app.get(DB);
    for (let run = 0; run < 2; run += 1) await seedTenants({ db, out: () => undefined });
    const tenant = await booted.app.get(TENANTS).bySlug(SECOND_TENANT.slug);
    const { cookie } = await signedIn(booted.app, ['notes.read'], tenant?.id);
    const res = await booted.hono.request('https://studio.localhost/v1/notes', { headers: { cookie } });
    expect(((await res.json()) as { items: Array<{ title: string }> }).items.map((i) => i.title)).toEqual([SECOND_TENANT_NOTE]);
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

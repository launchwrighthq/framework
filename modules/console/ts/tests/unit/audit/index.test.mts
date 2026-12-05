// The console endpoints of `audit` (`auditConsole` of `@launchwrighthq/console/audit`), through the test console.
import { AUDIT } from '@launchwrighthq/audit';
import { DB } from '@launchwrighthq/db';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { auditConsole, type AuditPageView } from '../../../src/audit/index.mts';
import { bootConsoleTest, type ConsoleTest, T1, T2 } from '../../../src/testing/index.mts';

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

const READER = 'u-reader';

async function boot(): Promise<ConsoleTest> {
  const test = await bootConsoleTest({ extensions: [auditConsole] });
  await test.grant(READER, ['console.enter', 'audit.read']);
  return test;
}

describe('auditConsole routes', () => {
  it('registers audit.read and mounts GET /v1/console/audit', async () => {
    t = await boot();
    expect(t.app.get(PERMISSIONS).all()).toContain('audit.read');
    expect(t.routes.routes.find((r) => r.id === 'console.audit.list')).toMatchObject({ method: 'GET', path: '/v1/console/audit' });
  });

  it('answers 401 without an actor and 403 without audit.read', async () => {
    t = await boot();
    expect((await t.call(null, '/v1/console/audit')).status).toBe(401);
    await t.grant('u-plain', ['console.enter']);
    const res = await t.call('u-plain', '/v1/console/audit');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'api.permission.denied' } });
  });
});

describe('GET /v1/console/audit', () => {
  it('gives the rows of the tenant newest first, with filters and keyset pages', async () => {
    t = await boot();
    const audit = t.app.get(AUDIT);
    for (const n of [1, 2, 3]) {
      await audit.record({ tenantId: T1, actor: { userId: 'u-a', tenantId: T1 }, action: 'articles.publish', entity: 'articles', entityId: `p${n}`, before: null, after: { n } });
    }
    await audit.record({ tenantId: T1, actor: { userId: 'u-b', tenantId: T1 }, action: 'articles.delete', entity: 'articles', entityId: 'p1', before: { n: 1 }, after: null });
    // Fixed times, so rows written in one millisecond never order by their random id part.
    const db = t.app.get(DB);
    for (const n of [1, 2, 3]) {
      await db.execute(sql.raw(`update audit_log set at = '2026-01-0${n}T00:00:00Z' where entity_id = 'p${n}' and action = 'articles.publish'`));
    }
    const first = (await (await t.call(READER, '/v1/console/audit?limit=2&action=articles.publish')).json()) as AuditPageView;
    expect(first.rows.map((r) => r.entityId)).toEqual(['p3', 'p2']);
    expect(first.nextCursor).not.toBeNull();
    const second = (await (await t.call(READER, `/v1/console/audit?limit=2&action=articles.publish&cursor=${encodeURIComponent(first.nextCursor ?? '')}`)).json()) as AuditPageView;
    expect(second.rows.map((r) => r.entityId)).toEqual(['p1']);
    expect(second.nextCursor).toBeNull();
    expect(typeof second.rows[0]?.at).toBe('string');
    const byActor = (await (await t.call(READER, '/v1/console/audit?actor=u-b')).json()) as AuditPageView;
    expect(byActor.rows).toEqual([expect.objectContaining({ action: 'articles.delete', actorId: 'u-b', before: { n: 1 }, after: null, via: null })]);
  });

  it('gives only the rows of the tenant of the actor', async () => {
    t = await boot();
    const audit = t.app.get(AUDIT);
    await audit.record({ tenantId: T1, actor: { userId: 'u-a', tenantId: T1 }, action: 'articles.publish', entity: 'articles', entityId: 'own', before: null, after: { n: 1 } });
    await audit.record({ tenantId: T2, actor: { userId: 'u-a', tenantId: T2 }, action: 'articles.publish', entity: 'articles', entityId: 'other', before: null, after: { n: 2 } });
    const page = (await (await t.call(READER, '/v1/console/audit')).json()) as AuditPageView;
    expect(page.rows.map((r) => r.entityId)).toEqual(['own']);
    expect((await t.call({ userId: READER, tenantId: T2 }, '/v1/console/audit')).status).toBe(403);
    await t.grant(READER, ['console.enter', 'audit.read'], T2);
    const other = (await (await t.call({ userId: READER, tenantId: T2 }, '/v1/console/audit')).json()) as AuditPageView;
    expect(other.rows.map((r) => r.entityId)).toEqual(['other']);
  });

  it('refuses a bad input with 400', async () => {
    t = await boot();
    const res = await t.call(READER, '/v1/console/audit?limit=500');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'api.input.invalid' } });
  });

  it('gives a page by offset in the order of the query', async () => {
    t = await boot();
    const audit = t.app.get(AUDIT);
    const actors = ['u-1', 'u-2', 'u-3', 'u-4', 'u-5'];
    for (const actor of actors) {
      await audit.record({ tenantId: T1, actor: { userId: actor, tenantId: T1 }, action: 'articles.publish', entity: 'articles', entityId: `of-${actor}`, before: null, after: { actor } });
    }
    const page = (await (await t.call(READER, '/v1/console/audit?order=-actor&offset=1&limit=2')).json()) as AuditPageView;
    expect(page.rows.map((r) => r.actorId)).toEqual(['u-4', 'u-3']);
    const ascending = (await (await t.call(READER, '/v1/console/audit?order=actor&offset=3&limit=2')).json()) as AuditPageView;
    expect(ascending.rows.map((r) => r.actorId)).toEqual(['u-4', 'u-5']);
  });

  it('keeps the rows whose fields hold the search text', async () => {
    t = await boot();
    const audit = t.app.get(AUDIT);
    await audit.record({ tenantId: T1, actor: { userId: 'u-a', tenantId: T1 }, action: 'articles.publish', entity: 'articles', entityId: 'p1', before: null, after: { n: 1 } });
    await audit.record({ tenantId: T1, actor: { userId: 'u-a', tenantId: T1 }, action: 'roles.assign', entity: 'roles', entityId: 'r1', before: null, after: { n: 2 } });
    const page = (await (await t.call(READER, '/v1/console/audit?q=ROLES')).json()) as AuditPageView;
    expect(page.rows.map((r) => r.action)).toEqual(['roles.assign']);
  });

  it('refuses an offset together with a cursor with 400', async () => {
    t = await boot();
    const res = await t.call(READER, '/v1/console/audit?offset=10&cursor=abc');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'audit.query.offset' } });
  });

  it('refuses an order outside the sortable fields with 400', async () => {
    t = await boot();
    const res = await t.call(READER, '/v1/console/audit?order=entity');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'api.input.invalid' } });
  });
});

describe('GET /v1/console/audit/filters', () => {
  it('lists the distinct values of a field in the tenant of the actor only', async () => {
    t = await boot();
    const audit = t.app.get(AUDIT);
    for (const action of ['roles.assign', 'articles.publish', 'articles.publish']) {
      await audit.record({ tenantId: T1, actor: { userId: 'u-a', tenantId: T1 }, action, entity: 'articles', entityId: 'p1', before: null, after: { action } });
    }
    await audit.record({ tenantId: T2, actor: { userId: 'u-b', tenantId: T2 }, action: 'other.tenant', entity: 'articles', entityId: 'p2', before: null, after: { n: 1 } });
    expect(t.routes.routes.find((r) => r.id === 'console.audit.filters')).toMatchObject({ method: 'GET', path: '/v1/console/audit/filters' });
    expect(await (await t.call(READER, '/v1/console/audit/filters?field=action')).json()).toEqual({ values: ['articles.publish', 'roles.assign'] });
    expect(await (await t.call(READER, '/v1/console/audit/filters?field=actor')).json()).toEqual({ values: ['u-a'] });
    expect(await (await t.call(READER, '/v1/console/audit/filters?field=action&q=ROLE')).json()).toEqual({ values: ['roles.assign'] });
  });

  it('refuses a field that has no menu and an operator without audit.read', async () => {
    t = await boot();
    const bad = await t.call(READER, '/v1/console/audit/filters?field=entityId');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'api.input.invalid' } });
    await t.grant('u-plain', ['console.enter']);
    expect((await t.call('u-plain', '/v1/console/audit/filters?field=action')).status).toBe(403);
  });
});

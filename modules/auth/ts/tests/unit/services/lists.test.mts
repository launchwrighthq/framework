// The paged reads of a tenant: `UserRepository.page`, `SessionService.listTenant` and `listFor`.
import { RBAC } from '@launchwrighthq/rbac';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSIONS, USERS } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const OTHER = '0190f0f0-0000-7000-8000-0000000000aa';
const DAY = 86_400_000;

let t: TestApp;
let clock: FakeClock;

beforeEach(async () => {
  clock = fakeClock('2026-11-11T10:00:01Z');
  t = await testApp({ clock });
});

afterEach(async () => {
  await t.close();
});

describe('UserRepository.page', () => {
  it('pages the users of one tenant, newest first, with the count, and matches q on email or id', async () => {
    const users = t.app.get(USERS);
    const ada = await users.create(TENANT, { email: 'ada@example.com' });
    const bob = await users.create(TENANT, { email: 'bob@example.com' });
    const pct = await users.create(TENANT, { email: 'a%b@example.com' });
    await users.create(OTHER, { email: 'ada@other.example' });

    const all = await users.page(TENANT, { page: 1, pageSize: 2 });
    expect(all.total).toBe(3);
    expect(all.rows.map((u) => u.id)).toEqual([pct.id, bob.id]);
    expect((await users.page(TENANT, { page: 2, pageSize: 2 })).rows.map((u) => u.id)).toEqual([ada.id]);

    expect(await users.page(TENANT, { q: 'ADA', page: 1, pageSize: 25 })).toMatchObject({ total: 1, rows: [{ id: ada.id }] });
    expect(await users.page(TENANT, { q: bob.id.toUpperCase(), page: 1, pageSize: 25 })).toMatchObject({ total: 1, rows: [{ id: bob.id }] });
    expect(await users.page(TENANT, { q: '%', page: 1, pageSize: 25 })).toMatchObject({ total: 1, rows: [{ id: pct.id }] });
    expect(await users.page(TENANT, { q: '  ', page: 1, pageSize: 25 })).toMatchObject({ total: 3 });
    expect((await users.page(OTHER, { page: 1, pageSize: 25 })).rows.map((u) => u.email)).toEqual(['ada@other.example']);
  });
});

describe('SessionService.listTenant and listFor', () => {
  it('pages the live sessions of one tenant, last active first, and leaves out revoked and expired ones', async () => {
    const start = Date.parse('2026-11-11T00:00:00Z');
    clock.set(new Date(start).toISOString());
    const users = t.app.get(USERS);
    const sessions = t.app.get(SESSIONS);
    const ada = await users.create(TENANT, { email: 'ada@example.com' });
    const bob = await users.create(TENANT, { email: 'bob@example.com' });
    const eve = await users.create(OTHER, { email: 'eve@example.com' });
    const stale = await sessions.create({ tenantId: TENANT, userId: ada.id, method: 'test', place: {} });
    clock.set(new Date(start + 3 * DAY).toISOString());
    const a1 = await sessions.create({ tenantId: TENANT, userId: ada.id, method: 'test', place: {} });
    const gone = await sessions.create({ tenantId: TENANT, userId: ada.id, method: 'test', place: {} });
    await sessions.revoke(gone.session.id, { userId: ada.id, tenantId: TENANT });
    clock.set(new Date(start + 4 * DAY).toISOString());
    const b1 = await sessions.create({ tenantId: TENANT, userId: bob.id, method: 'test', place: {} });
    await sessions.create({ tenantId: OTHER, userId: eve.id, method: 'test', place: {} });

    clock.set(new Date(start + 8 * DAY).toISOString());
    const page = await sessions.listTenant(TENANT, { page: 1, pageSize: 25 });
    expect(page.total).toBe(2);
    expect(page.rows.map((s) => s.id)).toEqual([b1.session.id, a1.session.id]);
    expect(page.rows.map((s) => s.id)).not.toContain(stale.session.id);
    expect((await sessions.listTenant(TENANT, { page: 2, pageSize: 1 })).rows.map((s) => s.id)).toEqual([a1.session.id]);
    expect(await sessions.listTenant(TENANT, { userId: bob.id, page: 1, pageSize: 25 })).toMatchObject({ total: 1, rows: [{ id: b1.session.id }] });
  });

  it('gives an actor without auth.revoke only their own sessions, and every session with it', async () => {
    const users = t.app.get(USERS);
    const sessions = t.app.get(SESSIONS);
    const ada = await users.create(TENANT, { email: 'ada@example.com' });
    const bob = await users.create(TENANT, { email: 'bob@example.com' });
    const own = await sessions.create({ tenantId: TENANT, userId: ada.id, method: 'test', place: {} });
    await sessions.create({ tenantId: TENANT, userId: bob.id, method: 'test', place: {} });
    const actor = { userId: ada.id, tenantId: TENANT };

    expect(await sessions.listFor(actor, { page: 1, pageSize: 25 })).toMatchObject({ total: 1, rows: [{ id: own.session.id }] });
    expect(await sessions.listFor(actor, { userId: bob.id, page: 1, pageSize: 25 })).toEqual({ rows: [], total: 0 });

    const rbac = t.app.get(RBAC);
    const system = { userId: 'seed', tenantId: TENANT, via: 'system' as const };
    const role = await rbac.createRole(system, { slug: 'support', label: 'Support' });
    await rbac.grant(system, role.id, ['auth.revoke']);
    await rbac.assign(system, ada.id, role.id);
    expect((await sessions.listFor(actor, { page: 1, pageSize: 25 })).total).toBe(2);
    expect(await sessions.listFor(actor, { userId: bob.id, page: 1, pageSize: 25 })).toMatchObject({ total: 1, rows: [{ userId: bob.id }] });
  });
});

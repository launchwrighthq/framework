// An impersonation session cannot start another impersonation, and every write
// during it records the real actor.
import { AUDIT, withAudit } from '@launchwrighthq/audit';
import { HttpError, routes } from '@launchwrighthq/http';
import { definePermissions, PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTH, type SessionActor, USERS } from '../../../src/index.mts';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

// The http handler gets `{ ctx, input }`; withAudit wants `(input, ctx)`. A small adapter.
const notesTable = routes((r) => {
  r.group({ prefix: '/notes', auth: 'session' }, (g) => {
    const write = withAudit(async (input: { text: string }) => ({ id: '0190f0f0-0000-7000-8000-000000000123', text: input.text }), {
      action: 'notes.write',
      entity: 'note',
      entityIdFrom: (_i, res) => res.id,
    });
    g.post('/', ({ ctx, input }) => write(input as { text: string }, { actor: ctx.actor as unknown as SessionActor, get: (tk) => ctx.get(tk) }));
  });
});

let t: TestApp;
let clock: FakeClock;
let admin: string;
let carol: string;
let dave: string;
let adminJar: Jar;

async function signIn(email: string): Promise<Jar> {
  const jar = new Jar();
  await jar.post(t, '/auth/magic-link', { email });
  await jar.openLink(t, lastLinkToken(t));
  return jar;
}

beforeEach(async () => {
  clock = fakeClock('2026-11-11T10:00:01Z');
  t = await testApp({ clock, tables: [notesTable] });
  t.app.get(PERMISSIONS).register(definePermissions('notes', ['write', 'delete']));
  const users = t.app.get(USERS);
  admin = (await users.create(TENANT, { email: 'admin@example.com' })).id;
  carol = (await users.create(TENANT, { email: 'carol@example.com' })).id;
  dave = (await users.create(TENANT, { email: 'dave@example.com' })).id;
  const rbac = t.app.get(RBAC);
  const system = { userId: 'seed', tenantId: TENANT, via: 'system' as const };
  const support = await rbac.createRole(system, { slug: 'support', label: 'Support' });
  await rbac.grant(system, support.id, ['auth.impersonate', 'notes.write']);
  await rbac.assign(system, admin, support.id);
  // Carol may impersonate too, so the nested attempt passes the route guard and reaches the service rule.
  await rbac.assign(system, carol, support.id);
  const boss = await rbac.createRole(system, { slug: 'boss', label: 'Boss' });
  await rbac.grant(system, boss.id, ['notes.delete']);
  await rbac.assign(system, dave, boss.id);
  adminJar = await signIn('admin@example.com');
});

afterEach(async () => {
  await t.close();
});

describe('impersonation', () => {
  it('starts with the banner flag, records the real actor on writes, and stops back to the real session', async () => {
    const adminToken = adminJar.cookies.get('__Host-lw_session');
    const started = await adminJar.post(t, '/auth/impersonate', { userId: carol });
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ userId: carol, impersonatorId: admin, kind: 'impersonation', banner: true });
    expect(adminJar.cookies.get('__Host-lw_origin')).toBe(adminToken);
    expect(adminJar.cookies.get('__Host-lw_session')).not.toBe(adminToken);

    const me = await adminJar.get(t, '/auth/session');
    expect(await me.json()).toMatchObject({ userId: carol, impersonatorId: admin, banner: true });

    expect((await adminJar.post(t, '/notes', { text: 'hello' })).status).toBe(200);
    const audit = t.app.get(AUDIT);
    const writes = await audit.query({ tenantId: TENANT, action: 'notes.write', limit: 10 });
    expect(writes.rows).toHaveLength(1);
    expect(writes.rows[0]).toMatchObject({ actorId: carol, impersonatorId: admin, via: 'session' });

    const start = await audit.query({ tenantId: TENANT, action: 'auth.impersonate.start', limit: 10 });
    expect(start.rows[0]).toMatchObject({ actorId: admin, impersonatorId: null, entityId: carol });

    const stopped = await adminJar.post(t, '/auth/impersonate/stop');
    expect(await stopped.json()).toMatchObject({ restored: true, userId: admin, kind: 'user' });
    expect(adminJar.cookies.get('__Host-lw_session')).toBe(adminToken);
    expect(adminJar.cookies.has('__Host-lw_origin')).toBe(false);
    const stop = await audit.query({ tenantId: TENANT, action: 'auth.impersonate.stop', limit: 10 });
    expect(stop.rows[0]).toMatchObject({ actorId: carol, impersonatorId: admin });

    expect(await (await adminJar.get(t, '/auth/session')).json()).toMatchObject({ userId: admin, banner: false });
  });

  it('refuses an impersonation from an impersonation session', async () => {
    await adminJar.post(t, '/auth/impersonate', { userId: carol });
    const nested = await adminJar.post(t, '/auth/impersonate', { userId: dave });
    expect(nested.status).toBe(403);
    expect(((await nested.json()) as { error: { code: string } }).error.code).toBe('auth.impersonate.nested');

    // The service refuses it too, for a caller that is not a route.
    const err = await t.app
      .get(AUTH)
      .impersonate({ userId: carol, tenantId: TENANT, via: 'session', impersonatorId: admin }, dave, {})
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe('auth.impersonate.nested');
  });

  it('needs auth.impersonate and refuses a target with more rights', async () => {
    const daveJar = await signIn('dave@example.com');
    const denied = await daveJar.post(t, '/auth/impersonate', { userId: carol });
    expect(denied.status).toBe(403);
    const up = await adminJar.post(t, '/auth/impersonate', { userId: dave });
    expect(up.status).toBe(403);
    expect(((await up.json()) as { error: { code: string } }).error.code).toBe('auth.impersonate.escalation');
    expect((await adminJar.post(t, '/auth/impersonate', { userId: admin })).status).toBe(400);
  });

  it('ends after 30 idle minutes', async () => {
    const start = Date.parse('2026-11-11T12:00:00Z');
    clock.set(new Date(start).toISOString());
    adminJar = await signIn('admin@example.com');
    await adminJar.post(t, '/auth/impersonate', { userId: carol });
    clock.set(new Date(start + 29 * 60_000).toISOString());
    expect((await adminJar.get(t, '/auth/session')).status).toBe(200);
    clock.set(new Date(start + 58 * 60_000).toISOString());
    expect((await adminJar.get(t, '/auth/session')).status).toBe(200);
    clock.set(new Date(start + 88 * 60_000 + 1).toISOString());
    expect((await adminJar.get(t, '/auth/session')).status).toBe(401);
  });

  it('gives 409 for a stop outside an impersonation', async () => {
    expect((await adminJar.post(t, '/auth/impersonate/stop')).status).toBe(409);
  });
});

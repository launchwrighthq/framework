// The console endpoints of `auth` (`authConsole`), through the test console.
import { randomBytes } from 'node:crypto';
import { AUDIT } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { bootConsoleTest, type ConsoleTest, json, SYSTEM, T1, T2 } from '@launchwrighthq/console/testing';
import { mailProvider } from '@launchwrighthq/mail';
import { RBAC } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authConsole, type SessionView, type UserDetailView, type UserView } from '../../../src/console/index.mts';
import { authProvider, authTables, SESSIONS, USERS } from '../../../src/index.mts';

const SECRET = 'a-test-secret-that-is-long-enough-1234';
const PLACE = { ip: '203.0.113.7', country: 'DE', device: 'Chrome on macOS' };
const OPERATOR_COOKIE = '__Host-lw_operator';

let t: ConsoleTest;
/** Users of T1: the operator, a plain user, and a second plain user. */
let op: string;
let ada: string;
let bob: string;
/** A user of T2. */
let eve: string;

beforeEach(async () => {
  t = await bootConsoleTest({
    providers: [secretsProvider, mailProvider, cacheProvider, authProvider],
    tables: authTables,
    config: {
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: SECRET, methods: { default: 'magic-link', drivers: { 'magic-link': {} } }, sessions: { audiences: { operator: { cookie: OPERATOR_COOKIE } } } },
    },
    extensions: [authConsole],
  });
  const users = t.app.get(USERS);
  op = (await users.create(T1, { email: 'op@example.com', displayName: 'Op' })).id;
  ada = (await users.create(T1, { email: 'ada@example.com', displayName: 'Ada' })).id;
  bob = (await users.create(T1, { email: 'bob@example.com' })).id;
  eve = (await users.create(T2, { email: 'eve@example.com' })).id;
  await users.link(T1, ada, { provider: 'email', subject: 'ada@example.com', email: 'ada@example.com', emailVerified: true });
});

afterEach(async () => {
  await t.close();
});

/** A session made through the auth service: its id, its token and its cookie pair. */
async function session(tenantId: string, userId: string): Promise<{ id: string; token: string; cookie: string }> {
  const sessions = t.app.get(SESSIONS);
  const { token, session: s } = await sessions.create({ tenantId, userId, method: 'magic-link', place: PLACE });
  return { id: s.id, token, cookie: `${sessions.settings.cookie}=${token}` };
}

/** The headers of a browser request with these cookies, plus the CSRF pair of `http`. */
function browser(...cookies: string[]): Record<string, string> {
  return { cookie: [...cookies, '__Host-lw_csrf=csrf-test'].join('; '), 'x-csrf-token': 'csrf-test' };
}

/** The `name=value` pairs of the `Set-Cookie` headers of an answer. */
function setCookies(res: Response): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of res.headers.getSetCookie()) {
    const [pair = ''] = line.split(';');
    const eq = pair.indexOf('=');
    out.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return out;
}

let globalSeq = 0;

/** Gives `userId` a new global role (no tenant: it counts in every tenant) with these leaves. */
async function grantGlobal(userId: string, leaves: string[]): Promise<void> {
  const rbac = t.app.get(RBAC);
  globalSeq += 1;
  const role = await rbac.createRole(SYSTEM, { slug: `global-role-${globalSeq}`, label: `Global ${globalSeq}` });
  await rbac.grant(SYSTEM, role.id, leaves);
  await rbac.assign(SYSTEM, userId, role.id);
}

async function auditRows(action: string): Promise<Array<Record<string, unknown>>> {
  return (await t.app.get(AUDIT).query({ tenantId: T1, action, limit: 10 })).rows as unknown as Array<Record<string, unknown>>;
}

describe('authConsole', () => {
  it('mounts each route with its id, method and path, and registers users.read', () => {
    const table = t.routes.routes.map((r) => [r.id, r.method, r.path]);
    expect(table).toEqual(
      expect.arrayContaining([
        ['console.auth.users.list', 'GET', '/v1/console/users'],
        ['console.auth.users.get', 'GET', '/v1/console/users/:id'],
        ['console.auth.sessions.list', 'GET', '/v1/console/sessions'],
        ['console.auth.sessions.revoke', 'POST', '/v1/console/sessions/:id/revoke'],
        ['console.auth.impersonate.start', 'POST', '/v1/console/impersonate'],
        ['console.auth.impersonate.stop', 'POST', '/v1/console/impersonate/stop'],
      ]),
    );
  });

  it('gives the display name and the email of the operator in the console me answer', async () => {
    await t.grant(op, ['console.enter']);
    const me = (await (await t.call(op, '/v1/console/me')).json()) as { operator: { name: string | null; email: string | null; role: string | null } };
    expect([me.operator.name, me.operator.email]).toEqual(['Op', 'op@example.com']);
    await t.grant(bob, ['console.enter']);
    const nameless = (await (await t.call(bob, '/v1/console/me')).json()) as { operator: { name: string | null; email: string | null } };
    expect([nameless.operator.name, nameless.operator.email]).toEqual([null, 'bob@example.com']);
  });

  describe('users', () => {
    it('lists the users of the tenant for users.read, newest first, with q on email or id', async () => {
      expect((await t.call(null, '/v1/console/users')).status).toBe(401);
      await t.grant(op, ['console.enter']);
      expect((await t.call(op, '/v1/console/users')).status).toBe(403);
      await t.grant(op, ['users.read']);
      const res = await t.call(op, '/v1/console/users');
      expect(res.status).toBe(200);
      const page = (await res.json()) as { rows: UserView[]; total: number };
      expect(page.total).toBe(3);
      expect(page.rows.map((r) => r.email)).toEqual(['bob@example.com', 'ada@example.com', 'op@example.com']);
      expect(page.rows.map((r) => r.id)).not.toContain(eve);
      const byEmail = (await (await t.call(op, '/v1/console/users?q=ADA')).json()) as { rows: UserView[]; total: number };
      expect(byEmail).toMatchObject({ total: 1, rows: [{ id: ada, displayName: 'Ada', status: 'active' }] });
      const byId = (await (await t.call(op, `/v1/console/users?q=${bob}`)).json()) as { rows: UserView[] };
      expect(byId.rows.map((r) => r.id)).toEqual([bob]);
      const second = (await (await t.call(op, '/v1/console/users?page=2&pageSize=2')).json()) as { rows: UserView[]; total: number };
      expect(second).toMatchObject({ total: 3, rows: [{ id: op }] });
    });

    it('reads one user with identities and a sessions summary, and gives 404 for a user of another tenant', async () => {
      await t.grant(op, ['console.enter', 'users.read']);
      await session(T1, ada);
      await session(T1, ada);
      const res = await t.call(op, `/v1/console/users/${ada}`);
      expect(res.status).toBe(200);
      const user = (await res.json()) as UserDetailView;
      expect(user).toMatchObject({ id: ada, email: 'ada@example.com', sessions: { live: 2 } });
      expect(user.sessions.lastSeenAt).not.toBeNull();
      expect(user.identities).toEqual([expect.objectContaining({ provider: 'email', subject: 'ada@example.com', emailVerified: true })]);
      expect(user.identities[0]).not.toHaveProperty('secret');
      const other = await t.call(op, `/v1/console/users/${eve}`);
      expect(other.status).toBe(404);
      expect(await other.json()).toMatchObject({ error: { code: 'auth.user.unknown' } });
      await t.grant(bob, ['console.enter']);
      expect((await t.call(bob, `/v1/console/users/${ada}`)).status).toBe(403);
    });
  });

  describe('sessions', () => {
    it('shows an operator without auth.revoke only their own sessions, and every session of the tenant with it', async () => {
      await t.grant(op, ['console.enter']);
      const own = await session(T1, op);
      await session(T1, ada);
      await session(T1, bob);
      await session(T2, eve);
      expect((await t.call(ada, '/v1/console/sessions')).status).toBe(403);

      const mine = (await (await t.call(op, '/v1/console/sessions')).json()) as { rows: SessionView[]; total: number };
      expect(mine).toMatchObject({ total: 1, rows: [{ id: own.id, userId: op, device: 'Chrome on macOS', ip: '203.0.113.7', country: 'DE', current: false }] });
      const notMine = (await (await t.call(op, `/v1/console/sessions?userId=${ada}`)).json()) as { rows: SessionView[]; total: number };
      expect(notMine).toEqual({ rows: [], total: 0 });

      await t.grant(op, ['auth.revoke']);
      const all = (await (await t.call(op, '/v1/console/sessions')).json()) as { rows: SessionView[]; total: number };
      expect(all.total).toBe(3);
      expect(all.rows.map((r) => r.userId).sort()).toEqual([op, ada, bob].sort());
      const ada1 = (await (await t.call(op, `/v1/console/sessions?userId=${ada}`)).json()) as { rows: SessionView[]; total: number };
      expect(ada1.rows.map((r) => r.userId)).toEqual([ada]);
    });

    it('shows the audience of each session in the list', async () => {
      await t.grant(op, ['console.enter']);
      const plain = await session(T1, op);
      const operator = await t.app.get(SESSIONS).create({ tenantId: T1, userId: op, method: 'magic-link', place: PLACE, audience: 'operator' });
      const { rows } = (await (await t.call(op, '/v1/console/sessions')).json()) as { rows: SessionView[] };
      expect(rows.map((r) => [r.id, r.audience]).sort()).toEqual(
        [
          [plain.id, 'default'],
          [operator.session.id, 'operator'],
        ].sort(),
      );
    });

    it('revokes a session through the service, writes its audit row, and refuses a session of another user or tenant', async () => {
      await t.grant(op, ['console.enter']);
      const own = await session(T1, op);
      const adas = await session(T1, ada);
      const eves = await session(T2, eve);

      const denied = await t.call(op, `/v1/console/sessions/${adas.id}/revoke`, json('POST', {}));
      expect(denied.status).toBe(404);
      expect(await denied.json()).toMatchObject({ error: { code: 'auth.session.unknown' } });

      const done = await t.call(op, `/v1/console/sessions/${own.id}/revoke`, json('POST', {}));
      expect(done.status).toBe(200);
      expect(await done.json()).toMatchObject({ id: own.id, userId: op });
      expect(await t.app.get(SESSIONS).verify(own.token)).toBeNull();

      await t.grant(op, ['auth.revoke']);
      expect((await t.call(op, `/v1/console/sessions/${adas.id}/revoke`, json('POST', {}))).status).toBe(200);
      expect((await t.call(op, `/v1/console/sessions/${eves.id}/revoke`, json('POST', {}))).status).toBe(404);
      expect(await t.app.get(SESSIONS).verify(eves.token)).not.toBeNull();

      const rows = await auditRows('auth.session.revoke');
      expect(rows.map((r) => r.entityId).sort()).toEqual([own.id, adas.id].sort());
      expect(rows.every((r) => r.actorId === op)).toBe(true);
    });
    it('refuses to revoke a session of a user who holds a leaf that the operator does not hold, in the tenant or globally', async () => {
      await t.grant(op, ['console.enter', 'auth.revoke', 'users.read']);
      const adas = await session(T1, ada);
      const bobs = await session(T1, bob);
      await t.grant(ada, ['roles.assign']);
      await grantGlobal(bob, ['users.read']);

      const tenantRank = await t.call(op, `/v1/console/sessions/${adas.id}/revoke`, json('POST', {}));
      expect(tenantRank.status).toBe(403);
      expect(await tenantRank.json()).toMatchObject({ error: { code: 'auth.session.forbidden' } });
      const globalRank = await t.call(op, `/v1/console/sessions/${bobs.id}/revoke`, json('POST', {}));
      expect(globalRank.status).toBe(403);
      expect(await globalRank.json()).toMatchObject({ error: { code: 'auth.session.forbidden' } });
      expect(await t.app.get(SESSIONS).verify(adas.token)).not.toBeNull();
      expect(await t.app.get(SESSIONS).verify(bobs.token)).not.toBeNull();
      expect(await auditRows('auth.session.revoke')).toEqual([]);
    });
  });

  describe('impersonation', () => {
    it('starts with the impersonation cookie and the origin cookie, and stops back to the real session', async () => {
      await t.grant(op, ['console.enter', 'auth.impersonate']);
      const own = await session(T1, op);
      const started = await t.call(op, '/v1/console/impersonate', json('POST', { userId: ada }, browser(own.cookie)));
      expect(started.status).toBe(200);
      expect(await started.json()).toMatchObject({ userId: ada, kind: 'impersonation', impersonatorId: op, current: true });
      const cookies = setCookies(started);
      const sessions = t.app.get(SESSIONS);
      const token = cookies.get(sessions.settings.cookie) ?? '';
      expect(cookies.get('__Host-lw_origin')).toBe(own.token);
      expect(await sessions.verify(token)).toMatchObject({ userId: ada, kind: 'impersonation', impersonatorId: op });
      expect(await auditRows('auth.impersonate.start')).toEqual([expect.objectContaining({ actorId: op, entityId: ada })]);

      const stopped = await t.call(null, '/v1/console/impersonate/stop', {
        method: 'POST',
        headers: browser(`${sessions.settings.cookie}=${token}`, `__Host-lw_origin=${own.token}`),
      });
      expect(stopped.status).toBe(200);
      expect(await stopped.json()).toMatchObject({ restored: true, userId: op });
      expect(setCookies(stopped).get(sessions.settings.cookie)).toBe(own.token);
      expect(await sessions.verify(token)).toBeNull();
      expect(await auditRows('auth.impersonate.stop')).toEqual([expect.objectContaining({ actorId: ada, impersonatorId: op })]);
    });

    it('refuses a start without the leaf, an escalation and a self impersonation, and a stop without an impersonation', async () => {
      await t.grant(op, ['console.enter']);
      expect((await t.call(op, '/v1/console/impersonate', json('POST', { userId: ada }))).status).toBe(403);
      await t.grant(op, ['auth.impersonate']);
      await t.grant(ada, ['users.read']);
      const escalation = await t.call(op, '/v1/console/impersonate', json('POST', { userId: ada }));
      expect(escalation.status).toBe(403);
      expect(await escalation.json()).toMatchObject({ error: { code: 'auth.impersonate.escalation' } });
      const self = await t.call(op, '/v1/console/impersonate', json('POST', { userId: op }));
      expect(self.status).toBe(400);
      expect(await self.json()).toMatchObject({ error: { code: 'auth.impersonate.self' } });
      expect((await t.call(op, '/v1/console/impersonate', json('POST', { userId: eve }))).status).toBe(404);
      expect(await auditRows('auth.impersonate.start')).toEqual([]);

      expect((await t.call(null, '/v1/console/impersonate/stop', { method: 'POST' })).status).toBe(401);
      const plain = await session(T1, bob);
      const none = await t.call(null, '/v1/console/impersonate/stop', { method: 'POST', headers: browser(plain.cookie) });
      expect(none.status).toBe(409);
      expect(await none.json()).toMatchObject({ error: { code: 'auth.impersonate.none' } });
    });

    it('refuses to impersonate a user with a global role or a role in another tenant that the operator does not hold there', async () => {
      await t.grant(op, ['console.enter', 'auth.impersonate', 'users.read']);
      await grantGlobal(ada, ['users.read']);
      await t.grant(bob, ['users.read'], T2);

      const global = await t.call(op, '/v1/console/impersonate', json('POST', { userId: ada }));
      expect(global.status).toBe(403);
      expect(await global.json()).toMatchObject({ error: { code: 'auth.impersonate.escalation', message: expect.stringContaining('users.read (global)') } });
      const otherTenant = await t.call(op, '/v1/console/impersonate', json('POST', { userId: bob }));
      expect(otherTenant.status).toBe(403);
      expect(await otherTenant.json()).toMatchObject({ error: { code: 'auth.impersonate.escalation', message: 'The user holds permissions that you do not hold: users.read (another tenant)' } });
      expect(await auditRows('auth.impersonate.start')).toEqual([]);

      await grantGlobal(op, ['users.read']);
      await t.grant(op, ['users.read'], T2);
      const own = await session(T1, op);
      expect((await t.call(op, '/v1/console/impersonate', json('POST', { userId: ada }, browser(own.cookie)))).status).toBe(200);
      expect((await t.call(op, '/v1/console/impersonate', json('POST', { userId: bob }, browser(own.cookie)))).status).toBe(200);
    });
  });
});

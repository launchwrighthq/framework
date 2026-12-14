import { AUDIT } from '@launchwrighthq/audit';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONSOLE_LINKS, CONSOLE_SESSIONS, SESSIONS } from '../../../src/index.mts';
import { kindHost } from '../../../src/services/console-sessions.mts';
import { Jar, TENANT } from '../../support/app.mts';
import { type ConsoleTestApp, consoleApp, LOGIN_AS_IDLE_MS, loginToken, PARTNER_COOKIE } from '../../support/console-kinds.mts';

const ENTER = '/auth/console/partner/enter';
const SESSION = '/auth/console/partner/session';
const SYSTEM = { userId: 'system', tenantId: TENANT, via: 'system' as const };

let clock: FakeClock;
let c: ConsoleTestApp;

beforeEach(async () => {
  clock = fakeClock('2026-12-13T10:00:00Z');
  c = await consoleApp(clock);
});

afterEach(async () => {
  await c.t.close();
});

async function enter(token: string): Promise<{ jar: Jar; res: Response }> {
  const jar = new Jar();
  const res = await jar.post(c.t, ENTER, { token });
  return { jar, res };
}

async function loginAsToken(): Promise<string> {
  const minted = await c.t.app.get(CONSOLE_LINKS).mint({ tenantId: TENANT, kind: 'partner_login_as', userId: c.owner, principalId: 'org-1', mintedBy: c.operator });
  return minted.token;
}

describe('POST /auth/console/partner/enter', () => {
  it('opens a session of the partner audience with the principal of the resolver', async () => {
    const { jar, res } = await enter(await loginToken(c.t, c.owner));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ userId: c.owner, consoleKind: 'partner', principalId: 'org-1', loginAs: false, principal: { id: 'org-1' } });
    expect(jar.cookies.has(PARTNER_COOKIE)).toBe(true);
    expect(jar.cookies.has('__Host-lw_session')).toBe(false);
    const me = await jar.get(c.t, SESSION);
    expect(await me.json()).toMatchObject({ userId: c.owner, consoleKind: 'partner', principal: { id: 'org-1', leaves: ['members.read'] }, loginAs: false, actorId: null });
  });

  it('gives one expired answer to a spent, a malformed and a wrong-kind token', async () => {
    const token = await loginToken(c.t, c.owner);
    expect((await enter(token)).res.status).toBe(200);
    const agency = await c.t.app.get(CONSOLE_LINKS).mint({ tenantId: TENANT, kind: 'agency_login', userId: c.owner });
    for (const bad of [token, 'short', agency.token]) {
      const { res } = await enter(bad);
      expect(res.status).toBe(410);
      expect(await res.json()).toMatchObject({ error: { code: 'auth.link.expired' } });
    }
  });

  it('refuses a user whom the resolver no longer admits and spends the link', async () => {
    const token = await loginToken(c.t, c.owner);
    c.access.members.delete(c.owner);
    expect((await enter(token)).res.status).toBe(410);
    c.access.members.set(c.owner, 'org-1');
    expect((await enter(token)).res.status).toBe(410);
  });

  it('refuses a request on another host than the kind host and leaves the link unspent', async () => {
    const minted = await c.t.app.get(CONSOLE_LINKS).mint({ tenantId: TENANT, kind: 'agency_login', userId: c.owner });
    const res = await new Jar().post(c.t, '/auth/console/agency/enter', { token: minted.token });
    expect(res.status).toBe(410);
    expect(await c.t.app.get(CONSOLE_LINKS).spend('agency', minted.token)).not.toBeNull();
  });

  it('writes the audit row of a link that an operator minted', async () => {
    await enter(await loginToken(c.t, c.owner, c.operator));
    const rows = await c.t.app.get(AUDIT).query({ tenantId: TENANT, action: 'auth.console-link.spent', limit: 10 });
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ actorId: c.operator, entityId: c.owner });
  });
});

describe('principal resolver', () => {
  it('answers a bare 401 on the next request after the resolver refuses', async () => {
    const { jar } = await enter(await loginToken(c.t, c.owner));
    expect((await jar.get(c.t, SESSION)).status).toBe(200);
    c.access.members.delete(c.owner);
    const res = await jar.get(c.t, SESSION);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: 'auth.unauthenticated' } });
  });

  it('keeps a partner cookie out of an operator route', async () => {
    const { jar } = await enter(await loginToken(c.t, c.owner));
    expect((await jar.get(c.t, '/operator/ping')).status).toBe(401);
  });
});

describe('Log in as', () => {
  it('acts as the owner with the operator as actor, behind the banner, with an audit row', async () => {
    const { jar, res } = await enter(await loginAsToken());
    expect(await res.json()).toMatchObject({ userId: c.owner, loginAs: true });
    expect(await (await jar.get(c.t, SESSION)).json()).toMatchObject({ userId: c.owner, loginAs: true, actorId: c.operator, banner: true });
    expect(c.access.queries.at(-1)).toEqual({ tenantId: TENANT, userId: c.owner, principalId: 'org-1', actorId: c.operator, loginAs: true });
    const audit = await c.t.app.get(AUDIT).query({ tenantId: TENANT, action: 'auth.login-as.start', limit: 10 });
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ actorId: c.operator, entityId: c.owner });
  });

  it('hides the login-as session from the session lists of the owner', async () => {
    await enter(await loginToken(c.t, c.owner));
    await enter(await loginAsToken());
    const listed = await c.t.app.get(CONSOLE_SESSIONS).list({ tenantId: TENANT, consoleKind: 'partner', userId: c.owner, principalId: 'org-1' });
    expect(listed.map((s) => s.kind)).toEqual(['user']);
    expect((await c.t.app.get(SESSIONS).list(TENANT, c.owner)).map((s) => s.id)).toEqual(listed.map((s) => s.id));
  });

  it('ends the session after one hour without a request and keeps it while in use', async () => {
    const { jar } = await enter(await loginAsToken());
    await clock.advance(LOGIN_AS_IDLE_MS - 60_000);
    expect((await jar.get(c.t, SESSION)).status).toBe(200);
    await clock.advance(LOGIN_AS_IDLE_MS - 60_000);
    expect((await jar.get(c.t, SESSION)).status).toBe(200);
    await clock.advance(LOGIN_AS_IDLE_MS);
    expect((await jar.get(c.t, SESSION)).status).toBe(401);
  });

  it('refuses each request once the operator loses the right to log in as', async () => {
    const { jar } = await enter(await loginAsToken());
    c.access.operators.delete(c.operator);
    expect((await jar.get(c.t, SESSION)).status).toBe(401);
  });
});

describe('ConsoleSessionService.endAccess', () => {
  it('ends the sessions and spends the links of a principal, with an audit row', async () => {
    const { jar } = await enter(await loginToken(c.t, c.owner));
    const pending = await loginToken(c.t, c.owner);
    const ended = await c.t.app.get(CONSOLE_SESSIONS).endAccess({ tenantId: TENANT, consoleKind: 'partner', principalId: 'org-1' }, SYSTEM);
    expect(ended).toBe(1);
    expect((await jar.get(c.t, SESSION)).status).toBe(401);
    expect((await enter(pending)).res.status).toBe(410);
    const audit = await c.t.app.get(AUDIT).query({ tenantId: TENANT, action: 'auth.console.access-end', limit: 10 });
    expect(audit.rows[0]).toMatchObject({ entityId: 'org-1', after: { sessions: 1, links: 1 } });
  });

  it('refuses a filter that names neither a user nor a principal', async () => {
    const err = await c.t.app
      .get(CONSOLE_SESSIONS)
      .endAccess({ tenantId: TENANT, consoleKind: 'partner' }, SYSTEM)
      .catch((e: unknown) => e);
    expect((err as LaunchwrightError).code).toBe('auth.console.filter');
  });
});

describe('kindHost', () => {
  it('matches a host without a port on every port of the request', () => {
    expect(kindHost('Partners.Example.com:8443', 'partners.example.com')).toBe(true);
    expect(kindHost('partners.example.com:8443', 'partners.example.com:443')).toBe(false);
    expect(kindHost('app.example.com', 'partners.example.com')).toBe(false);
  });
});

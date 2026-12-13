// Several accounts in one browser: the list, use and sign-out routes with
// `auth.accounts.maxPerDevice` above 1, and the 404 while the option is off.
import { afterEach, describe, expect, it } from 'vitest';
import { DB } from '@launchwrighthq/db';
import { RBAC } from '@launchwrighthq/rbac';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;

afterEach(async () => {
  await t.close();
});

async function signIn(jar: Jar, email: string): Promise<string> {
  await jar.post(t, '/auth/magic-link', { email });
  expect((await jar.openLink(t, lastLinkToken(t))).status).toBe(303);
  return ((await (await jar.get(t, '/auth/session')).json()) as { userId: string }).userId;
}

type AccountWire = { userId: string; current: boolean };

async function accounts(jar: Jar): Promise<AccountWire[]> {
  const body = (await (await jar.get(t, '/auth/accounts')).json()) as { accounts: AccountWire[] };
  return body.accounts.map((a) => ({ userId: a.userId, current: a.current }));
}

describe('GET /auth/accounts', () => {
  it('lists the acting account first and the other signed-in account after it', async () => {
    t = await testApp({ auth: { accounts: { maxPerDevice: 3 } } });
    const jar = new Jar();
    const ada = await signIn(jar, 'ada@example.com');
    const ben = await signIn(jar, 'ben@example.com');
    expect(await accounts(jar)).toEqual([
      { userId: ben, current: true },
      { userId: ada, current: false },
    ]);
  });

  it('drops the oldest account past maxPerDevice', async () => {
    t = await testApp({ auth: { accounts: { maxPerDevice: 2 } } });
    const jar = new Jar();
    await signIn(jar, 'ada@example.com');
    const ben = await signIn(jar, 'ben@example.com');
    const cy = await signIn(jar, 'cy@example.com');
    expect(await accounts(jar)).toEqual([
      { userId: cy, current: true },
      { userId: ben, current: false },
    ]);
  });

  it('reads at most 10 tokens of a 90-token accounts cookie in one session query', async () => {
    t = await testApp({ auth: { accounts: { maxPerDevice: 3 } } });
    const jar = new Jar();
    const ada = await signIn(jar, 'ada@example.com');
    const ben = await signIn(jar, 'ben@example.com');
    const forged = Array.from({ length: 89 }, (_, i) => `${'x'.repeat(41)}${String(i).padStart(2, '0')}`);
    jar.cookies.set('__Host-lw_accounts', [jar.cookies.get('__Host-lw_accounts'), ...forged].join(','));
    const client = (t.app.get(DB).orm as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client;
    const query = client.query.bind(client);
    const reads: unknown[][] = [];
    client.query = (...args: unknown[]) => {
      if (/^select .*"token_hash" in/i.test(String(args[0]))) reads.push(args[1] as unknown[]);
      return query(...args);
    };
    expect(await accounts(jar)).toEqual([
      { userId: ben, current: true },
      { userId: ada, current: false },
    ]);
    // One read for the session cookie of the guard, one for the whole accounts cookie.
    expect(reads.map((params) => params.length)).toEqual([1, 10]);
  });

  it('answers 404 auth.accounts.off while maxPerDevice is 1', async () => {
    t = await testApp();
    const jar = new Jar();
    await signIn(jar, 'ada@example.com');
    const res = await jar.get(t, '/auth/accounts');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.accounts.off');
  });
});

describe('POST /auth/accounts/:userId/use', () => {
  it('makes the other signed-in account the acting one', async () => {
    t = await testApp({ auth: { accounts: { maxPerDevice: 3 } } });
    const jar = new Jar();
    const ada = await signIn(jar, 'ada@example.com');
    const ben = await signIn(jar, 'ben@example.com');
    expect(await (await jar.post(t, `/auth/accounts/${ada}/use`)).json()).toEqual({ userId: ada });
    expect(await accounts(jar)).toEqual([
      { userId: ada, current: true },
      { userId: ben, current: false },
    ]);
  });

  it('answers 404 auth.account.unknown for a user that this browser holds no session of', async () => {
    t = await testApp({ auth: { accounts: { maxPerDevice: 3 } } });
    const jar = new Jar();
    await signIn(jar, 'ada@example.com');
    const other = await signIn(new Jar(), 'ben@example.com');
    const res = await jar.post(t, `/auth/accounts/${other}/use`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.account.unknown');
  });
});

describe('POST /auth/accounts/:userId/sign-out', () => {
  it('ends the session of the other account and keeps the acting one', async () => {
    t = await testApp({ auth: { accounts: { maxPerDevice: 3 } } });
    const jar = new Jar();
    const ada = await signIn(jar, 'ada@example.com');
    const ben = await signIn(jar, 'ben@example.com');
    const adaToken = jar.cookies.get('__Host-lw_accounts') ?? '';
    expect((await jar.post(t, `/auth/accounts/${ada}/sign-out`)).status).toBe(204);
    expect(await accounts(jar)).toEqual([{ userId: ben, current: true }]);
    const stale = new Jar();
    stale.cookies.set('__Host-lw_session', adaToken);
    expect((await stale.get(t, '/auth/session')).status).toBe(401);
  });
});

describe('auth.accounts.header', () => {
  const HEADER = 'x-app-account';
  const on = { auth: { accounts: { maxPerDevice: 3, header: HEADER } } };

  function current(jar: Jar, extra: Record<string, string> = {}): Promise<Response> {
    return jar.get(t, '/auth/session', extra);
  }

  async function userOf(res: Response): Promise<string> {
    expect(res.status).toBe(200);
    return ((await res.json()) as { userId: string }).userId;
  }

  // Ben signs in first, then Ada: Ada is the active account and Ben waits in the accounts cookie.
  async function twoAccounts(): Promise<{ jar: Jar; ada: string; ben: string }> {
    const jar = new Jar();
    const ben = await signIn(jar, 'ben@example.com');
    const ada = await signIn(jar, 'ada@example.com');
    return { jar, ada, ben };
  }

  const UNAUTHENTICATED = { status: 401, code: 'auth.unauthenticated' };

  async function refusal(res: Response): Promise<{ status: number; code: string }> {
    return { status: res.status, code: ((await res.json()) as { error: { code: string } }).error.code };
  }

  function signOutWith(jar: Jar, headers: Record<string, string>): Promise<Response> {
    return t.request('/auth/sign-out', { method: 'POST', headers: { ...jar.headers({ 'content-type': 'application/json' }), ...headers }, body: '{}' });
  }

  it('acts as the user that the header names and as the active account without it', async () => {
    t = await testApp(on);
    const { jar, ada, ben } = await twoAccounts();
    expect(await userOf(await current(jar, { [HEADER]: ben }))).toBe(ben);
    expect(await userOf(await current(jar))).toBe(ada);
    expect(await userOf(await current(jar, { [HEADER]: ada }))).toBe(ada);
  });

  it('answers 401 for a user with no session on this browser and never falls back', async () => {
    t = await testApp(on);
    const { jar } = await twoAccounts();
    const stranger = await signIn(new Jar(), 'cy@example.com');
    expect(await refusal(await current(jar, { [HEADER]: stranger }))).toEqual(UNAUTHENTICATED);
    expect(await refusal(await current(jar, { [HEADER]: '' }))).toEqual(UNAUTHENTICATED);
  });

  it('answers 401 for an account whose session on this browser ended', async () => {
    t = await testApp(on);
    const { jar, ben } = await twoAccounts();
    expect((await jar.post(t, `/auth/accounts/${ben}/sign-out`)).status).toBe(204);
    expect(await refusal(await current(jar, { [HEADER]: ben }))).toEqual(UNAUTHENTICATED);
  });

  it('keeps the active account, and accounts.use still switches it', async () => {
    t = await testApp(on);
    const { jar, ada, ben } = await twoAccounts();
    expect(await userOf(await current(jar, { [HEADER]: ben }))).toBe(ben);
    expect(await accounts(jar)).toEqual([
      { userId: ada, current: true },
      { userId: ben, current: false },
    ]);
    expect((await jar.post(t, `/auth/accounts/${ben}/use`)).status).toBe(200);
    expect(await userOf(await current(jar))).toBe(ben);
  });

  it('lists the pinned account first and the active account after it', async () => {
    t = await testApp(on);
    const { jar, ada, ben } = await twoAccounts();
    const body = (await (await jar.get(t, '/auth/accounts', { [HEADER]: ben })).json()) as { accounts: AccountWire[] };
    expect(body.accounts.map((a) => ({ userId: a.userId, current: a.current }))).toEqual([
      { userId: ben, current: true },
      { userId: ada, current: false },
    ]);
  });

  it('signs out the pinned account and keeps the session cookie of the active one', async () => {
    t = await testApp(on);
    const { jar, ada, ben } = await twoAccounts();
    const res = await signOutWith(jar, { [HEADER]: ben });
    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie().filter((c) => c.startsWith('__Host-lw_session='))).toEqual([]);
    jar.take(res);
    expect(await userOf(await current(jar))).toBe(ada);
    expect(await refusal(await current(jar, { [HEADER]: ben }))).toEqual(UNAUTHENTICATED);
  });

  it('refuses an impersonation from the pinned account with 409 auth.account.pinned', async () => {
    t = await testApp(on);
    const { jar, ada, ben } = await twoAccounts();
    const rbac = t.app.get(RBAC);
    const system = { userId: 'seed', tenantId: TENANT, via: 'system' as const };
    const support = await rbac.createRole(system, { slug: 'support', label: 'Support' });
    await rbac.grant(system, support.id, ['auth.impersonate']);
    await rbac.assign(system, ben, support.id);
    const res = await t.request('/auth/impersonate', { method: 'POST', headers: { ...jar.headers({ 'content-type': 'application/json' }), [HEADER]: ben }, body: JSON.stringify({ userId: ada }) });
    expect(await refusal(res)).toEqual({ status: 409, code: 'auth.account.pinned' });
  });

  it('keeps the CSRF check of a write that carries the header', async () => {
    t = await testApp(on);
    const { jar, ben } = await twoAccounts();
    const res = await signOutWith(jar, { [HEADER]: ben, 'x-csrf-token': 'not-the-cookie' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('http.csrf.invalid');
  });

  it('ignores the header on a request with an Authorization header such as an API key', async () => {
    t = await testApp(on);
    const { jar, ada, ben } = await twoAccounts();
    expect(await userOf(await current(jar, { [HEADER]: ben, authorization: 'Bearer lw_test_key' }))).toBe(ada);
  });

  it('ignores the header while auth.accounts.header is unset', async () => {
    t = await testApp({ auth: { accounts: { maxPerDevice: 3 } } });
    const { jar, ada, ben } = await twoAccounts();
    expect(await userOf(await current(jar, { [HEADER]: ben }))).toBe(ada);
  });

  describe('with headerValue email', () => {
    const byEmail = { auth: { accounts: { maxPerDevice: 3, header: HEADER, headerValue: 'email' } } };

    it('acts as the user whose email the header names, in any letter case', async () => {
      t = await testApp(byEmail);
      const { jar, ada, ben } = await twoAccounts();
      expect(await userOf(await current(jar, { [HEADER]: 'Ben@Example.com' }))).toBe(ben);
      expect(await userOf(await current(jar, { [HEADER]: 'ada@example.com' }))).toBe(ada);
    });

    it('answers 401 for a user id or an email with no session on this browser', async () => {
      t = await testApp(byEmail);
      const { jar, ben } = await twoAccounts();
      await signIn(new Jar(), 'cy@example.com');
      expect(await refusal(await current(jar, { [HEADER]: ben }))).toEqual(UNAUTHENTICATED);
      expect(await refusal(await current(jar, { [HEADER]: 'cy@example.com' }))).toEqual(UNAUTHENTICATED);
    });
  });
});

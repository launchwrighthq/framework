import { DB } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH, AUTH_METHODS, type FakeMethod, type SignInRequest, USER_CREATED_HOOKS, type UserCreatedContext, UserCreatedHookRegistry, VISITORS } from '../../../src/index.mts';
import { closeApps, TENANT, type TestApp, testApp } from '../../support/app.mts';

afterEach(closeApps);

const VISITOR = 'v'.repeat(43);

function request(visitorCookie?: string): SignInRequest {
  return {
    tenantId: TENANT,
    locale: 'en',
    origin: 'https://app.example.com',
    linkUrl: 'https://app.example.com/auth/magic-link/{token}',
    callbackUrl: 'https://app.example.com/auth/oidc/fake/callback',
    place: { ip: '203.0.113.7' },
    ...(visitorCookie !== undefined ? { visitorCookie } : {}),
  };
}

async function signIn(t: TestApp, subject: string, visitorCookie?: string) {
  const token = (t.app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
  return t.app.get(AUTH).signIn('fake', { token }, request(visitorCookie));
}

async function userCount(t: TestApp): Promise<number> {
  const r = (await t.app.get(DB).execute(sql`select count(*)::int as n from auth_users`)) as unknown as { rows: Array<{ n: number }> };
  return r.rows[0]?.n ?? 0;
}

describe('UserCreatedHookRegistry', () => {
  it('refuses a second hook of one module', () => {
    const hooks = new UserCreatedHookRegistry().register({ module: 'a', order: 10, created: async () => {} });
    expect(() => hooks.register({ module: 'a', order: 20, created: async () => {} })).toThrow(expect.objectContaining({ code: 'auth.user_created.duplicate' }));
  });

  it('lists the hooks by order, then by module name', () => {
    const noop = async (): Promise<void> => {};
    const hooks = new UserCreatedHookRegistry()
      .register({ module: 'b', order: 20, created: noop })
      .register({ module: 'c', order: 10, created: noop })
      .register({ module: 'a', order: 20, created: noop });
    expect(hooks.list().map((h) => h.module)).toEqual(['c', 'a', 'b']);
  });
});

describe('AuthService.signIn user-created hooks', () => {
  it('runs each hook once for a new user with the visitor of the request', async () => {
    const t = await testApp();
    const seen: Array<Omit<UserCreatedContext, 'tx' | 'now'>> = [];
    t.app.get(USER_CREATED_HOOKS).register({ module: 'probe', order: 10, created: async ({ tx: _tx, now: _now, ...rest }) => void seen.push(rest) });
    const visitor = await t.app.get(VISITORS).touch(TENANT, VISITOR);
    const first = await signIn(t, 'ada', VISITOR);
    await signIn(t, 'ada', VISITOR);
    expect(seen).toEqual([{ tenantId: TENANT, userId: first.user.id, visitorId: visitor.id, provider: 'fake', place: { ip: '203.0.113.7' } }]);
  });

  it('gives a null visitor to the hook of a request without a visitor cookie', async () => {
    const t = await testApp();
    const visitors: Array<string | null> = [];
    t.app.get(USER_CREATED_HOOKS).register({ module: 'probe', order: 10, created: async (ctx) => void visitors.push(ctx.visitorId) });
    await signIn(t, 'bob');
    expect(visitors).toEqual([null]);
  });

  it('rolls the new user back when a hook fails', async () => {
    const t = await testApp();
    t.app.get(USER_CREATED_HOOKS).register({
      module: 'probe',
      order: 10,
      created: async () => {
        throw new Error('hook refused');
      },
    });
    await expect(signIn(t, 'cy')).rejects.toThrow('hook refused');
    expect(await userCount(t)).toBe(0);
  });
});

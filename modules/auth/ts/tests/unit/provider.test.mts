import { auditProvider } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { HTTP_GUARDS } from '@launchwrighthq/http';
import { ACCOUNTS, BootError, createApp } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { PERMISSIONS, rbacProvider } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH, authProvider, authRouteTable, permissionGuard, USERS } from '../../src/index.mts';
import { closeApps, SECRET, type TestApp, testApp } from '../support/app.mts';

const providers = [dbProvider, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider];
const base = { db: { driver: 'pglite' }, secrets: { default: 'fake' }, mail: { default: 'fake' } };

async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const err = await (async () => {
    const app = createApp({ providers, config: { ...base, ...config }, env: 'production' });
    await app.boot();
    await app.shutdown();
  })().then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(err instanceof BootError)) throw new Error(`expected BootError, got ${String(err)}`);
  return err;
}

afterEach(closeApps);

describe('authProvider', () => {
  it('fails boot without auth.secret and names the key', async () => {
    const err = await bootError({});
    expect(err.message).toContain('auth.secret');
    expect(err.message).toContain('.env.production');
  });

  it('fails boot for a short secret', async () => {
    expect((await bootError({ auth: { secret: 'short' } })).message).toContain('auth.secret');
  });

  it('fails boot when a method misses a required key, and names it', async () => {
    const err = await bootError({ auth: { secret: SECRET, methods: { default: 'magic-link', drivers: { 'telegram-initdata': {} } } } });
    expect(err.message).toContain('auth.methods.drivers.telegram-initdata.botToken');
    const google = await bootError({ auth: { secret: SECRET, methods: { default: 'google', drivers: { google: { clientId: 'x' } } } } });
    expect(google.message).toContain('auth.methods.drivers.google.clientSecret');
  });

  it('fails boot for an unknown method and a bad rate', async () => {
    expect((await bootError({ auth: { secret: SECRET, methods: { default: 'carrier-pigeon', drivers: {} } } })).message).toContain('auth.methods.default');
    const rate = await bootError({ auth: { secret: SECRET, methods: { default: 'magic-link', drivers: { 'magic-link': { perEmail: 'often' } } } } });
    expect(rate.message).toContain('auth.methods.drivers.magic-link.perEmail');
  });

  it('fails boot when an email code goes out with a link and no origin is set', async () => {
    const methods = { default: 'email-otp', drivers: { 'email-otp': { link: true } } };
    expect((await bootError({ auth: { secret: SECRET, methods } })).message).toContain('auth.baseUrl');
  });

  it('registers the leaves and binds the guards after the guards of earlier providers', async () => {
    const t = await testApp();
    expect(t.app.get(PERMISSIONS).has('auth.impersonate')).toBe(true);
    expect(t.app.get(PERMISSIONS).has('auth.revoke')).toBe(true);
    const guards = t.app.get(HTTP_GUARDS);
    expect(guards).toHaveLength(2);
    const session = authRouteTable.routes.find((r) => r.id === 'session.current');
    expect(session === undefined ? undefined : guards[0]?.(session)?.enforces).toEqual(['auth']);
    expect(guards[1]).toBe(permissionGuard);
  });

  it('keeps the purge schedule of one app when another app stops', async () => {
    await testApp({ providers: [queueProvider] });
    const other = await testApp({ providers: [queueProvider] });
    await other.close();
    expect(registeredSchedules().map((s) => s.name)).toContain('auth.purge');
  });

  it('binds ACCOUNTS with the state of each user for the api module', async () => {
    const t = await testApp();
    const tenantId = '00000000-0000-0000-0000-000000000000';
    const users = t.app.get(USERS);
    const ann = await users.create(tenantId, { email: 'ann@example.com' });
    const bob = await users.create(tenantId, { email: 'bob@example.com' });
    await users.setStatus(tenantId, bob.id, 'blocked');
    const accounts = t.app.get(ACCOUNTS);
    expect(await accounts.status(tenantId, ann.id)).toBe('active');
    expect(await accounts.status(tenantId, bob.id)).toBe('blocked');
    expect(await accounts.status(tenantId, '0190f0f0-0000-7000-8000-0000000000ff')).toBe('deleted');
  });

  it('has the route ids of the module, of the plan, of the sign-in screens and of the account routes', () => {
    expect(authRouteTable.routes.map((r) => r.id).sort()).toEqual(
      [
        'accounts.list',
        'accounts.sign-out',
        'accounts.use',
        'activity.list',
        'devices.forget',
        'devices.list',
        'devices.rename',
        'devices.seen',
        'handoff.claim',
        'handoff.start',
        'device.sign-in',
        'handoff.wait',
        'identities.list',
        'identities.unlink',
        'invites.accept',
        'invites.peek',
        'link.confirm',
        'link.peek',
        'link.start',
        'password.change',
        'password.reset.confirm',
        'password.reset.request',
        'sessions.end-all',
        'timezone.set',
        'totp.disable',
        'visitor.claim',
        'visitor.touch',
        'impersonate.start',
        'impersonate.stop',
        'magic-link.confirm',
        'magic-link.consume',
        'magic-link.csrf',
        'magic-link.request',
        'oidc.callback',
        'oidc.id-token',
        'oidc.start',
        'options',
        'otp.request',
        'otp.verify',
        'password.sign-in',
        'session.current',
        'sessions.list',
        'sessions.revoke',
        'sessions.revoke-others',
        'sign-out',
        'telegram.initdata',
        'totp.enroll',
        'totp.recovery-codes',
        'totp.verify',
      ].sort(),
    );
  });

  it('applies config auth.routes: prefix, disable, replace', async () => {
    const t = await testApp({ auth: { routes: { prefix: '/account/auth', disable: ['password.sign-in'], replace: { 'otp.request': () => ({ replaced: true }) } } } });
    expect((await t.request('/auth/magic-link', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(404);
    expect((await t.request('/account/auth/password', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(404);
    const replaced = await t.request('/account/auth/otp', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(await replaced.json()).toEqual({ replaced: true });
    const sent = await t.request('/account/auth/magic-link', { method: 'POST', body: JSON.stringify({ email: 'p@example.com' }), headers: { 'content-type': 'application/json' } });
    expect(sent.status).toBe(202);
    expect(t.mail().last().message.text).toContain('https://app.example.com/account/auth/magic-link/');
  });
});

describe('authProvider without the mail module', () => {
  const PASSWORD_ONLY = { methods: { default: 'password', drivers: { password: { N: 1024 } } }, passwordReset: false, invites: false };
  const SYSTEM = { userId: 'system', tenantId: '00000000-0000-0000-0000-000000000000', via: 'system' as const };

  async function bootWithoutMail(auth: Record<string, unknown>): Promise<BootError> {
    const err = await testApp({ mail: false, auth }).then(
      () => undefined,
      (e: unknown) => e,
    );
    if (!(err instanceof BootError)) throw new Error(`expected BootError, got ${String(err)}`);
    return err;
  }

  async function post(t: TestApp, path: string, body: unknown): Promise<Response> {
    return t.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  }

  async function refusal(res: Response): Promise<[number, string]> {
    return [res.status, ((await res.json()) as { error: { code: string } }).error.code];
  }

  it('boots with password sign-in and the mail features off, and signs in', async () => {
    const t = await testApp({ mail: false, auth: PASSWORD_ONLY });
    const user = await t.app.get(USERS).create(SYSTEM.tenantId, { email: 'ada@example.com' });
    await t.app.get(AUTH).setPassword(SYSTEM, user.id, 'long enough password');
    expect((await post(t, '/auth/password', { email: 'ada@example.com', password: 'long enough password' })).status).toBe(200);
  });

  it('fails boot with auth.mail.missing and the key of the first mail feature', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{}, 'auth.methods.default'],
      [{ ...PASSWORD_ONLY, methods: { default: 'password', drivers: { password: {}, 'email-otp': {} } } }, 'auth.methods.drivers.email-otp'],
      [{ ...PASSWORD_ONLY, passwordReset: {} }, 'auth.passwordReset'],
      [{ ...PASSWORD_ONLY, invites: {} }, 'auth.invites'],
    ];
    for (const [auth, configKey] of cases) {
      const err = await bootWithoutMail(auth);
      expect([err.code, err.context]).toEqual(['auth.mail.missing', expect.objectContaining({ module: 'auth', key: configKey })]);
      expect(err.message).toContain(configKey);
    }
  });

  it('answers 404 to a reset request and an invite when the features are off', async () => {
    const t = await testApp({ auth: { passwordReset: false, invites: false } });
    expect(await refusal(await post(t, '/auth/password/reset', { email: 'ada@example.com' }))).toEqual([404, 'auth.password-reset.off']);
    expect(await refusal(await post(t, '/auth/password/reset/confirm', { token: 'x', password: 'long enough password' }))).toEqual([404, 'auth.password-reset.off']);
    await expect(t.app.get(AUTH).invite(SYSTEM, { email: 'ben@example.com' }, 'https://app.example.com', 'en')).rejects.toMatchObject({ status: 404, code: 'auth.invite.off' });
  });
});

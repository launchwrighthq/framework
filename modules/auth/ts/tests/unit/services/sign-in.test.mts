// Identities and account merge, and the email-otp and password routes.
import { HttpError } from '@launchwrighthq/http';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH, AUTH_ACTIVITY, AUTH_METHODS, AUTH_SECOND_FACTORS, USERS } from '../../../src/index.mts';
import { type FakeMethod, FakeSecondFactor } from '../../../src/testing/index.mts';
import { Jar, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp | undefined;

afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function code(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  return e instanceof HttpError ? `${e.status} ${e.code}` : String(e);
}

describe('identities and merge', () => {
  it('finds, merges on a verified email, and creates', async () => {
    t = await testApp();
    const users = t.app.get(USERS);
    const opts = { mergeVerifiedEmail: true, signUp: true };
    const a = await users.resolve(TENANT, { provider: 'email', subject: 'ada@example.com', email: 'ada@example.com', emailVerified: true }, opts);
    expect(a.how).toBe('created');
    expect(a.user.email).toBe('ada@example.com');
    const again = await users.resolve(TENANT, { provider: 'email', subject: 'ada@example.com', email: 'ada@example.com', emailVerified: true }, opts);
    expect(again).toMatchObject({ how: 'found', user: { id: a.user.id } });
    const google = await users.resolve(TENANT, { provider: 'google', subject: 'g-1', email: 'ADA@example.com', emailVerified: true }, opts);
    expect(google).toMatchObject({ how: 'merged', user: { id: a.user.id } });
    expect((await users.identitiesOf(TENANT, a.user.id)).map((i) => i.provider).sort()).toEqual(['email', 'google']);
    // An unverified email never merges and is not set on the new user.
    const unverified = await users.resolve(TENANT, { provider: 'google', subject: 'g-2', email: 'ada@example.com', emailVerified: false }, opts);
    expect(unverified.how).toBe('created');
    expect(unverified.user.id).not.toBe(a.user.id);
    expect(unverified.user.email).toBeNull();
  });

  it('gives 409 when merge is off and 403 when sign-up is closed', async () => {
    t = await testApp();
    const users = t.app.get(USERS);
    await users.resolve(TENANT, { provider: 'email', subject: 'ada@example.com', email: 'ada@example.com', emailVerified: true }, { mergeVerifiedEmail: true, signUp: true });
    expect(
      await code(users.resolve(TENANT, { provider: 'google', subject: 'g-1', email: 'ada@example.com', emailVerified: true }, { mergeVerifiedEmail: false, signUp: true })),
    ).toBe('409 auth.email.taken');
    expect(await code(users.resolve(TENANT, { provider: 'google', subject: 'g-3' }, { mergeVerifiedEmail: true, signUp: false }))).toBe('403 auth.signup.closed');
  });

  it('refuses to link an identity of another user with 409, and the owner can replace the secret', async () => {
    t = await testApp();
    const users = t.app.get(USERS);
    const ada = await users.create(TENANT, { email: 'ada@example.com' });
    const ben = await users.create(TENANT, { email: 'ben@example.com' });
    const identity = { provider: 'password', subject: 'ada@example.com' };
    await users.link(TENANT, ada.id, identity, 'hash-1');
    expect(await code(users.link(TENANT, ben.id, identity, 'hash-2'))).toBe('409 auth.identity.taken');
    expect(await users.identityOf(TENANT, 'password', 'ada@example.com')).toMatchObject({ userId: ada.id, secret: 'hash-1' });
    await users.link(TENANT, ada.id, identity, 'hash-3');
    expect(await users.identityOf(TENANT, 'password', 'ada@example.com')).toMatchObject({ userId: ada.id, secret: 'hash-3' });
  });

  it('keeps users of two tenants apart', async () => {
    t = await testApp();
    const users = t.app.get(USERS);
    const other = '0190f0f0-0000-7000-8000-0000000000bb';
    const opts = { mergeVerifiedEmail: true, signUp: true };
    const id = { provider: 'telegram', subject: '42' };
    const a = await users.resolve(TENANT, id, opts);
    const b = await users.resolve(other, id, opts);
    expect(a.user.id).not.toBe(b.user.id);
    expect(await users.find(other, a.user.id)).toBeUndefined();
  });
});

describe('email-otp route', () => {
  it('signs in with the mailed code and closes the code after 5 wrong attempts', async () => {
    t = await testApp();
    const app = t;
    const jar = new Jar();
    expect((await jar.post(app, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
    const mailed = /code is (\d{6})/.exec(app.mail().last().message.text ?? '')?.[1] ?? '';
    const wrong = mailed === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect((await jar.post(app, '/auth/otp/verify', { email: 'ada@example.com', code: wrong })).status).toBe(401);
    const fifth = await jar.post(app, '/auth/otp/verify', { email: 'ada@example.com', code: wrong });
    expect(fifth.status).toBe(429);
    expect((await jar.post(app, '/auth/otp/verify', { email: 'ada@example.com', code: mailed })).status).toBe(401);

    await jar.post(app, '/auth/otp', { email: 'ada@example.com' });
    const next = /code is (\d{6})/.exec(app.mail().last().message.text ?? '')?.[1] ?? '';
    const ok = await jar.post(app, '/auth/otp/verify', { email: 'ADA@example.com', code: next });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ created: true, kind: 'user' });
    expect((await jar.post(app, '/auth/otp/verify', { email: 'ada@example.com', code: next })).status).toBe(401);
  });
});

describe('password', () => {
  it('signs in after setPassword, refuses a wrong password, and keeps only a scrypt hash', async () => {
    t = await testApp();
    const user = await t.app.get(USERS).create(TENANT, { email: 'pw@example.com' });
    const auth = t.app.get(AUTH);
    expect(await code(auth.setPassword({ userId: user.id, tenantId: TENANT }, user.id, 'short'))).toBe('400 auth.password.length');
    expect(await code(auth.setPassword({ userId: 'someone', tenantId: TENANT }, user.id, 'long enough password'))).toBe('403 auth.denied');
    await auth.setPassword({ userId: user.id, tenantId: TENANT }, user.id, 'long enough password');
    const [identity] = (await t.app.get(USERS).identitiesOf(TENANT, user.id)).filter((i) => i.provider === 'password');
    expect(identity?.secret).toMatch(/^scrypt\$1024\$8\$1\$/);

    const jar = new Jar();
    expect((await jar.post(t, '/auth/password', { email: 'pw@example.com', password: 'wrong password!' })).status).toBe(401);
    expect((await jar.post(t, '/auth/password', { email: 'nobody@example.com', password: 'whatever' })).status).toBe(401);
    const ok = await jar.post(t, '/auth/password', { email: 'PW@example.com', password: 'long enough password' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ userId: user.id, created: false });
  });

  it('signs in a user name under nameDomain and offers names in the options', async () => {
    t = await testApp({ auth: { methods: { default: 'password', drivers: { password: { N: 1024, nameDomain: 'operators.invalid' } } } } });
    const user = await t.app.get(USERS).create(TENANT, { email: 'admin@operators.invalid' });
    await t.app.get(AUTH).setPassword({ userId: 'system', tenantId: TENANT, via: 'system' }, user.id, 'long enough password');
    const jar = new Jar();
    expect(await (await jar.get(t, '/auth/options')).json()).toMatchObject({ default: 'password', password: { names: true } });
    expect((await jar.post(t, '/auth/password', { email: 'admin', password: 'wrong password!' })).status).toBe(401);
    const failed = await t.app.get(AUTH_ACTIVITY).list(TENANT, user.id, { limit: 5 });
    expect(failed.map((e) => e.kind)).toContain('sign-in.failed');
    const ok = await jar.post(t, '/auth/password', { email: 'admin', password: 'long enough password' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ userId: user.id, created: false });
  });

  it('gives no names in the options and 400 for a user name without nameDomain', async () => {
    t = await testApp();
    const jar = new Jar();
    expect(await (await jar.get(t, '/auth/options')).json()).not.toHaveProperty('password');
    expect((await jar.post(t, '/auth/password', { email: 'admin', password: 'long enough password' })).status).toBe(400);
  });

  it('gives 404 for a method that is off', async () => {
    t = await testApp({ auth: { methods: { default: 'magic-link', drivers: {} } } });
    const res = await new Jar().post(t, '/auth/password', { email: 'pw@example.com', password: 'x' });
    expect(res.status).toBe(404);
  });
});

describe('a method that checked the second factor', () => {
  const req = { tenantId: TENANT, locale: 'en', origin: 'https://app.example.com', linkUrl: 'https://app.example.com/auth/magic-link/{token}', callbackUrl: 'https://app.example.com/auth/oidc/fake/callback', place: {} };

  it('opens a session with no challenge for a user with the factor on', async () => {
    t = await testApp({ auth: { secondFactor: { default: 'fake' } } });
    const auth = t.app.get(AUTH);
    const method = t.app.get(AUTH_METHODS).driver('fake') as FakeMethod;
    const first = await auth.signIn('fake', { token: method.issue({ subject: 'mail-1' }) }, req);
    (t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor).enable(first.user.id, '246810');
    expect((await auth.signIn('fake', { token: method.issue({ subject: 'mail-1' }) }, req)).kind).toBe('second-factor');
    const checked = await auth.signIn('fake', { token: method.issue({ subject: 'mail-1', secondFactor: 'checked' }) }, req);
    expect(checked).toMatchObject({ kind: 'session', user: { id: first.user.id } });
  });
});

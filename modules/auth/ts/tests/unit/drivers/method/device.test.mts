// The guest account of a native install: one secret gives one guest, the row holds only the hash of
// the secret, new guests have a rate limit, and a guest joins an account that holds another device.
import { randomBytes } from 'node:crypto';
import { DB } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_METHODS, DeviceMethod, type MethodContext, USERS } from '../../../../src/index.mts';
import { type FakeMethod, testMethodContext } from '../../../../src/testing/index.mts';
import { closeApps, Jar, TENANT, type TestApp, testApp } from '../../../support/app.mts';

const secret = (): string => randomBytes(32).toString('base64url');
const NATIVE = { headers: { 'x-lw-surface': 'ios' } };

afterEach(closeApps);

function guestApp(device: Record<string, unknown> = {}, auth: Record<string, unknown> = {}): Promise<TestApp> {
  return testApp({ auth: { methods: { default: 'magic-link', drivers: { 'magic-link': {}, fake: {}, device } }, ...auth } });
}

interface Answer {
  userId: string;
  created: boolean;
}

async function install(t: TestApp, value: string): Promise<{ jar: Jar } & Answer> {
  const jar = new Jar(NATIVE);
  const res = await jar.post(t, '/auth/device', { secret: value });
  expect(res.status).toBe(200);
  return { jar, ...((await res.json()) as Answer) };
}

async function codeOf(res: Response): Promise<string> {
  return `${res.status} ${((await res.json()) as { error?: { code?: string } }).error?.code}`;
}

describe('POST /auth/device', () => {
  it('makes one guest for one secret and signs the same guest in again', async () => {
    const t = await guestApp();
    const value = secret();
    const first = await install(t, value);
    const again = await install(t, value);
    const other = await install(t, secret());
    expect(first.created).toBe(true);
    expect(again).toMatchObject({ created: false, userId: first.userId });
    expect(other.userId).not.toBe(first.userId);
  });

  it('gives a bearer client its token', async () => {
    const t = await guestApp();
    const jar = new Jar({ headers: { 'x-lw-transport': 'bearer' } });
    const body = (await (await jar.post(t, '/auth/device', { secret: secret() })).json()) as { sessionToken?: string };
    expect(body.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('stores the hash of the secret only', async () => {
    const t = await guestApp();
    const value = secret();
    await install(t, value);
    const rows = (await t.app.get(DB).execute(sql`select provider, subject from auth_identities`)).rows as Array<{ provider: string; subject: string }>;
    expect(rows).toEqual([{ provider: 'device', subject: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    for (const table of ['auth_identities', 'auth_users', 'auth_sessions', 'auth_events', 'audit_log']) {
      expect(JSON.stringify((await t.app.get(DB).execute(sql`select * from ${sql.identifier(table)}`)).rows)).not.toContain(value);
    }
  });

  it('limits new guests per address and still signs in a known one', async () => {
    const t = await guestApp({ newPerIp: '2/1h' });
    const known = secret();
    await install(t, known);
    await install(t, secret());
    expect(await codeOf(await new Jar(NATIVE).post(t, '/auth/device', { secret: secret() }))).toBe('429 auth.rate.limited');
    expect((await install(t, known)).created).toBe(false);
  });

  it('answers 404 while the method is off', async () => {
    const t = await testApp();
    expect(await codeOf(await new Jar(NATIVE).post(t, '/auth/device', { secret: secret() }))).toBe('404 auth.method.off');
  });
});

describe('DeviceMethod', () => {
  it.each([
    ['a short value', 'abc123', 400],
    ['a value with other characters', 'a b'.repeat(20), 400],
    ['a repeated value', 'ab'.repeat(30), 401],
    ['no value', undefined, 400],
  ])('refuses %s as an install secret', async (_, value, status) => {
    await expect(new DeviceMethod().verify({ secret: value }, testMethodContext())).rejects.toMatchObject({ status });
  });

  it('counts the addresses of one IPv6 /64 as one', async () => {
    const method = new DeviceMethod({ newPerIp: '1/1h' });
    const ctx = testMethodContext({ ip: '2001:db8:1:2::1', limits: true });
    await method.verify({ secret: secret() }, ctx);
    await expect(method.verify({ secret: secret() }, { ...ctx, ip: '2001:db8:1:2:ffff::9' })).rejects.toMatchObject({ status: 429 });
    await expect(method.verify({ secret: secret() }, { ...ctx, ip: '2001:db8:1:3::1' })).resolves.toMatchObject({ provider: 'device' });
  });

  it('counts requests without an address in one bucket', async () => {
    const method = new DeviceMethod({ newPerIp: '1/1h' });
    const ctx: MethodContext = testMethodContext({ limits: true });
    delete ctx.ip;
    await method.verify({ secret: secret() }, ctx);
    await expect(method.verify({ secret: secret() }, ctx)).rejects.toMatchObject({ status: 429 });
  });
});

describe('a guest that joins an account', () => {
  // Links the `fake` identity `subject` to the session of `jar`.
  async function link(t: TestApp, jar: Jar, subject: string): Promise<Response> {
    const token = (t.app.get(AUTH_METHODS).driver('fake') as FakeMethod).issue({ subject });
    return jar.post(t, '/auth/link/confirm', { method: 'fake', input: { token } });
  }

  it('merges a second install into the account, and both secrets then sign in to it', async () => {
    const t = await guestApp({}, { identities: { many: ['device'] } });
    const [phone, tablet] = [secret(), secret()];
    const first = await install(t, phone);
    expect(await (await link(t, first.jar, 'person-1')).json()).toMatchObject({ action: 'linked' });
    const second = await install(t, tablet);
    expect(await (await link(t, second.jar, 'person-1')).json()).toMatchObject({ action: 'switched', userId: first.userId });
    expect(await (await second.jar.get(t, '/auth/session')).json()).toMatchObject({ userId: first.userId });
    expect((await install(t, phone)).userId).toBe(first.userId);
    expect((await install(t, tablet)).userId).toBe(first.userId);
    const held = await t.app.get(USERS).identitiesOf(TENANT, first.userId);
    expect(held.map((i) => i.provider).sort()).toEqual(['device', 'device', 'fake']);
  });

  it('refuses the merge while device is not in identities.many', async () => {
    const t = await guestApp();
    const first = await install(t, secret());
    await link(t, first.jar, 'person-1');
    const second = await install(t, secret());
    expect(await codeOf(await link(t, second.jar, 'person-1'))).toBe('409 auth.join.refused');
  });

  it('links a second install to a signed-in user who holds one', async () => {
    const t = await guestApp({}, { identities: { many: ['device'] } });
    const first = await install(t, secret());
    const next = secret();
    const res = await first.jar.post(t, '/auth/link/confirm', { method: 'device', input: { secret: next } });
    expect(await res.json()).toMatchObject({ action: 'linked' });
    expect((await install(t, next)).userId).toBe(first.userId);
  });
});

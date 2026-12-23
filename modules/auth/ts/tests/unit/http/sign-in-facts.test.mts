// The facts of a method beside its identity: the answer of a sign-in holds them, a second factor and
// a redirect keep them, and no table does.
import { DB } from '@launchwrighthq/db';
import type { JWTPayload } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH, AUTH_METHODS, AUTH_SECOND_FACTORS, GoogleMethod, identities, USERS, users, type VerifiedIdentity } from '../../../src/index.mts';
import { type FakeMethod, type FakeSecondFactor, signInitData } from '../../../src/testing/index.mts';
import { closeApps, Jar, TENANT, type TestApp, testApp } from '../../support/app.mts';
import { emulateOidc } from '../../support/oidc-emulator.mts';

const BOT = '123456:AAE-test-bot-token-abcdefghij';
const FACTS = { startParam: 'promo42', botId: 123456, username: 'ada_l', isPremium: true };
const G = {
  issuer: 'https://accounts.google.com',
  clientId: 'client-1.apps.googleusercontent.com',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
};

// A redirect method of a project that gives a fact.
class FactsGoogle extends GoogleMethod {
  protected override identityOf(claims: JWTPayload): VerifiedIdentity {
    return { ...super.identityOf(claims), facts: { hostedDomain: 'example.com' } };
  }
}

function launch(): string {
  const user = JSON.stringify({ id: 4242, first_name: 'Ada', username: 'ada_l', is_premium: true });
  return signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user, start_param: 'promo42' }, BOT);
}

function miniApp(auth: Record<string, unknown> = {}): Promise<TestApp> {
  return testApp({ auth: { methods: { default: 'telegram-initdata', drivers: { 'telegram-initdata': { botToken: BOT } } }, ...auth } });
}

afterEach(closeApps);

describe('sign-in facts', () => {
  it('answers the launch facts of a Mini App sign-in and stores none of them', async () => {
    const t = await miniApp();
    const body = (await (await new Jar().post(t, '/auth/telegram/initdata', { initData: launch() })).json()) as { facts?: unknown };
    expect(body.facts).toEqual(FACTS);
    const stored = JSON.stringify([await t.app.get(DB).select().from(users), await t.app.get(DB).select().from(identities)]);
    expect(stored).not.toContain('promo42');
    expect(stored).not.toContain('ada_l');
  });

  it('leaves out the start parameter and the username that a launch does not have', async () => {
    const t = await miniApp();
    const user = JSON.stringify({ id: 4242, first_name: 'Ada' });
    const res = await new Jar().post(t, '/auth/telegram/initdata', { initData: signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user }, BOT) });
    expect(((await res.json()) as { facts?: unknown }).facts).toEqual({ botId: 123456, isPremium: false });
  });

  it('keeps the facts over the second factor', async () => {
    const t = await miniApp({ secondFactor: { default: 'fake' } });
    const { userId } = (await (await new Jar().post(t, '/auth/telegram/initdata', { initData: launch() })).json()) as { userId: string };
    (t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor).enable(userId, '246810');
    const jar = new Jar();
    expect(await (await jar.post(t, '/auth/telegram/initdata', { initData: launch() })).json()).toEqual({ secondFactor: 'totp' });
    expect(await (await jar.post(t, '/auth/totp/verify', { code: '246810' })).json()).toMatchObject({ userId, facts: FACTS });
  });

  it('gives a bearer client its token after the second factor', async () => {
    const t = await miniApp({ secondFactor: { default: 'fake' } });
    const { userId } = (await (await new Jar().post(t, '/auth/telegram/initdata', { initData: launch() })).json()) as { userId: string };
    (t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor).enable(userId, '246810');
    const app = new Jar({ headers: { 'x-lw-transport': 'bearer' } });
    await app.post(t, '/auth/telegram/initdata', { initData: launch() });
    const { sessionToken } = (await (await app.post(t, '/auth/totp/verify', { code: '246810' })).json()) as { sessionToken: string };
    expect((await t.request('/auth/session', { headers: { authorization: `Session ${sessionToken}` } })).status).toBe(200);
  });

  it('gives the facts of a redirect sign-in with the session that it opened, and with no other one', async () => {
    const emu = await emulateOidc(G);
    const t = await testApp({ auth: { methods: { default: 'magic-link', drivers: { 'magic-link': {}, google: { clientId: G.clientId, clientSecret: 's' } } } } });
    t.app.get(AUTH_METHODS).extend('google', (cfg) => new FactsGoogle(cfg, { fetch: emu.fetch }));
    const signIn = async (jar: Jar, sub: string): Promise<void> => {
      const location = (await jar.get(t, '/auth/oidc/google/start')).headers.get('location') ?? '';
      const done = await jar.get(t, `/auth/oidc/google/callback?code=${emu.authorize(location, { sub })}&state=${new URL(location).searchParams.get('state')}`);
      expect(done.status).toBe(303);
      expect(done.headers.get('location')).toBe('/');
    };
    const jar = new Jar();
    await signIn(jar, 'g-1');
    expect(await (await jar.get(t, '/auth/session')).json()).toMatchObject({ facts: { hostedDomain: 'example.com' } });
    const other = new Jar();
    await signIn(other, 'g-2');
    other.cookies.set('__Host-lw_facts', jar.cookies.get('__Host-lw_facts') ?? '');
    expect(await (await other.get(t, '/auth/session')).json()).not.toHaveProperty('facts');
  });

  it('refuses facts of a method that are over 2048 bytes, and creates no user', async () => {
    const t = await testApp();
    const fake = t.app.get(AUTH_METHODS).driver('fake') as FakeMethod;
    const token = fake.issue({ subject: 'p-1', facts: { note: 'x'.repeat(2100) } });
    const req = { tenantId: TENANT, locale: 'en', origin: 'https://app.example.com', linkUrl: '', callbackUrl: '', place: {} };
    await expect(t.app.get(AUTH).signIn('fake', { token }, req)).rejects.toMatchObject({ code: 'auth.method.facts' });
    expect(await t.app.get(USERS).identityOf(TENANT, 'fake', 'p-1')).toBeUndefined();
  });
});

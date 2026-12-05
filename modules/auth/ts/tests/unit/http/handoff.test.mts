// The handoff between surfaces: web login, PWA claim, the Telegram confirm of a
// visitor and its poll, and the bearer session of a Mini App or a native app.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSIONS, USERS } from '../../../src/index.mts';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;

beforeEach(async () => {
  t = await testApp({ auth: { handoff: { telegram: 'https://t.me/test_bot/app?startapp=link_{token}' } } });
});

afterEach(async () => {
  await t.close();
});

async function signIn(jar: Jar, email: string): Promise<void> {
  await jar.post(t, '/auth/magic-link', { email });
  await jar.openLink(t, lastLinkToken(t));
}

function tokenOf(url: string, param: string): string {
  return new URL(url).searchParams.get(param) ?? '';
}

describe('POST /auth/handoff', () => {
  it('carries the account to another browser once with a web-login token', async () => {
    const phone = new Jar();
    await signIn(phone, 'ada@example.com');
    const { url } = (await (await phone.post(t, '/auth/handoff', { target: 'web' })).json()) as { url: string };
    const laptop = new Jar();
    const claimed = await laptop.post(t, '/auth/handoff/claim', { token: tokenOf(url, 'lw_login') });
    expect(claimed.status).toBe(200);
    const me = (await (await laptop.get(t, '/auth/session')).json()) as { userId: string };
    expect(me.userId).toBe((await t.app.get(USERS).findByEmail(TENANT, 'ada@example.com'))?.id);
    expect((await new Jar().post(t, '/auth/handoff/claim', { token: tokenOf(url, 'lw_login') })).status).toBe(410);
  });

  it('spends the pending PWA claims of a user who signs out', async () => {
    const browser = new Jar();
    await signIn(browser, 'ada@example.com');
    const { url } = (await (await browser.post(t, '/auth/handoff', { target: 'pwa' })).json()) as { url: string };
    await browser.post(t, '/auth/sign-out');
    expect((await new Jar().post(t, '/auth/handoff/claim', { token: tokenOf(url, 'lw_claim') })).status).toBe(410);
  });

  it('signs a waiting visitor in after the Mini App confirms', async () => {
    const visitor = new Jar();
    const { url } = (await (await visitor.post(t, '/auth/handoff', { target: 'telegram' })).json()) as { url: string };
    const token = (new URL(url).searchParams.get('startapp') ?? '').replace(/^link_/, '');
    expect(await (await visitor.get(t, '/auth/handoff/wait')).json()).toEqual({ waiting: true });
    const miniApp = new Jar();
    await signIn(miniApp, 'tg@example.com');
    const peek = (await (await miniApp.get(t, `/auth/link/peek?token=${token}`)).json()) as { action: string };
    expect(peek.action).toBe('sign-in');
    expect(await (await miniApp.post(t, '/auth/link/confirm', { token })).json()).toMatchObject({ action: 'handed-off' });
    const won = await visitor.get(t, '/auth/handoff/wait');
    expect(await won.json()).toMatchObject({ claimed: true });
    expect((await visitor.get(t, '/auth/session')).status).toBe(200);
    expect(await (await visitor.get(t, '/auth/handoff/wait')).json()).toEqual({ waiting: true });
  });

  it('refuses a handoff target that config does not set', async () => {
    const browser = new Jar();
    await signIn(browser, 'ada@example.com');
    const res = await browser.post(t, '/auth/handoff', { target: 'app' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.handoff.target');
  });
});

describe('bearer sessions', () => {
  it('gives the token in the body, reads only the header, and never the cookie', async () => {
    const app = new Jar({ headers: { 'x-lw-transport': 'bearer', 'x-lw-surface': 'ios', 'x-lw-device': 'phone-key-00001' } });
    await app.post(t, '/auth/otp', { email: 'ada@example.com' });
    const code = /code is (\d{6})/.exec(t.mail().last().message.text ?? '')?.[1] ?? '';
    const res = await app.post(t, '/auth/otp/verify', { email: 'ada@example.com', code });
    const body = (await res.json()) as { sessionToken: string; transport: string };
    expect(body.transport).toBe('bearer');
    expect(res.headers.getSetCookie().some((c) => c.startsWith('__Host-lw_session='))).toBe(false);
    const header = await t.request('/auth/session', { headers: { authorization: `Session ${body.sessionToken}` } });
    expect(header.status).toBe(200);
    const cookie = await t.request('/auth/session', { headers: { cookie: `__Host-lw_session=${body.sessionToken}` } });
    expect(cookie.status).toBe(401);
  });

  it('refuses a cookie session token in the header', async () => {
    const browser = new Jar();
    await signIn(browser, 'ada@example.com');
    const token = browser.cookies.get('__Host-lw_session') ?? '';
    expect((await t.request('/auth/session', { headers: { authorization: `Session ${token}` } })).status).toBe(401);
    expect((await t.app.get(SESSIONS).verify(token)) !== null).toBe(true);
  });
});

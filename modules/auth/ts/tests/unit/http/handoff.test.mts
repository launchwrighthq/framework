// The handoff between surfaces: web login, PWA claim, the Telegram confirm of a
// visitor and its poll, the first touch of a visitor, and the bearer session of a Mini App or a
// native app.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authRoutes, LINK_TOKENS, SESSIONS, USERS, VISITORS } from '../../../src/index.mts';
import { closeApps, Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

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

describe('POST /auth/visitor', () => {
  const UA = 'Mozilla/5.0 (iPhone) Instagram 300.0';

  async function firstTouchOf(jar: Jar): Promise<unknown> {
    return (await t.app.get(VISITORS).find(TENANT, jar.cookies.get('__Host-lw_visitor') ?? ''))?.firstTouch;
  }

  it('stores the landing path of a same-origin Referer and the user agent of the request', async () => {
    const browser = new Jar({ headers: { 'user-agent': UA, referer: 'https://app.example.com/series/7?utm_source=ig&lw_login=secret' } });
    const res = await browser.post(t, '/auth/visitor', { surface: 'browser', utm: { utm_source: 'ig' }, landing: '/other' });
    expect(res.status).toBe(200);
    expect(await firstTouchOf(browser)).toEqual({ surface: 'browser', utm: { utm_source: 'ig' }, landing: '/series/7', userAgent: UA });
  });

  it('takes the landing path of the body when the Referer is of another origin', async () => {
    const browser = new Jar({ headers: { 'user-agent': UA, referer: 'https://www.google.com/' } });
    await browser.post(t, '/auth/visitor', { referrer: 'https://www.google.com/', landing: '/pricing?ref=x' });
    expect(await firstTouchOf(browser)).toEqual({ referrer: 'https://www.google.com/', landing: '/pricing', userAgent: UA });
  });

  it('refuses a user agent or a start parameter in the body', async () => {
    expect((await new Jar().post(t, '/auth/visitor', { userAgent: 'x' })).status).toBe(400);
    expect((await new Jar().post(t, '/auth/visitor', { startParam: 'promo42' })).status).toBe(400);
  });

  it('keeps the first touch with facts when a later touch comes', async () => {
    const browser = new Jar({ headers: { 'user-agent': UA } });
    await browser.post(t, '/auth/visitor', { landing: '/first' });
    await browser.post(t, '/auth/visitor', { landing: '/second', channel: 'ads' });
    expect(await firstTouchOf(browser)).toEqual({ landing: '/first', userAgent: UA });
  });

  it('answers 404 to initData when the telegram-initdata method is off', async () => {
    const res = await new Jar().post(t, '/auth/visitor', { initData: 'auth_date=1&hash=x' });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.method.off');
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

  it('gives no session for a malformed Session header beside a live session cookie', async () => {
    const browser = new Jar();
    await signIn(browser, 'ada@example.com');
    const ask = async (authorization: string) => (await t.request('/auth/session', { headers: browser.headers({ authorization }) })).status;
    expect(await ask('Session short')).toBe(401);
    expect(await ask('Session')).toBe(401);
    expect(await ask(`session ${'x'.repeat(44)}`)).toBe(401);
    expect(await ask('Basic YTpi')).toBe(200);
    expect(await ask('SessionX abc')).toBe(200);
  });

  it('reads the scheme name of the header in any letter case', async () => {
    const user = await t.app.get(USERS).create(TENANT, { email: 'case@example.com' });
    const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {}, transport: 'bearer' });
    expect((await t.request('/auth/session', { headers: { authorization: `session ${token}` } })).status).toBe(200);
  });

  it('refuses a cookie session token in the header', async () => {
    const browser = new Jar();
    await signIn(browser, 'ada@example.com');
    const token = browser.cookies.get('__Host-lw_session') ?? '';
    expect((await t.request('/auth/session', { headers: { authorization: `Session ${token}` } })).status).toBe(401);
    expect((await t.app.get(SESSIONS).verify(token)) !== null).toBe(true);
  });
});

describe('handoff across session audiences', () => {
  const OPERATOR = '/operator/auth';
  let two: TestApp;

  beforeEach(async () => {
    two = await testApp({
      auth: { handoff: { telegram: 'https://t.me/test_bot/app?startapp=link_{token}' }, sessions: { audiences: { operator: { cookie: '__Host-lw_operator' } } } },
      mount: (app) => [authRoutes(app, { audience: 'operator', prefix: OPERATOR })],
    });
  });

  afterEach(closeApps);

  async function webToken(jar: Jar): Promise<string> {
    await jar.post(two, '/auth/magic-link', { email: 'ada@example.com' });
    await jar.openLink(two, lastLinkToken(two));
    const { url } = (await (await jar.post(two, '/auth/handoff', { target: 'web' })).json()) as { url: string };
    return tokenOf(url, 'lw_login');
  }

  async function codeOf(res: Response): Promise<string | undefined> {
    return ((await res.json()) as { error?: { code?: string } }).error?.code;
  }

  it('refuses a token of a default session on the operator mount and leaves it unspent', async () => {
    const token = await webToken(new Jar());
    const operator = new Jar();
    const refused = await operator.post(two, `${OPERATOR}/handoff/claim`, { token });
    expect(refused.status).toBe(410);
    expect(await codeOf(refused)).toBe('auth.handoff.invalid');
    expect(operator.cookies.has('__Host-lw_operator')).toBe(false);
    expect((await new Jar().post(two, '/auth/handoff/claim', { token })).status).toBe(200);
  });

  it('claims a token that has no audience on the default mount only', async () => {
    const user = await two.app.get(USERS).create(TENANT, { email: 'old@example.com' });
    const { token } = await two.app.get(LINK_TOKENS).mint({ tenantId: TENANT, kind: 'web-login', userId: user.id, intent: 'sign-in' });
    expect((await new Jar().post(two, `${OPERATOR}/handoff/claim`, { token })).status).toBe(410);
    expect((await new Jar().post(two, '/auth/handoff/claim', { token })).status).toBe(200);
  });

  it('gives the user of a default Mini App confirm only to a poll of the default mount', async () => {
    const visitor = new Jar();
    const { url } = (await (await visitor.post(two, `${OPERATOR}/handoff`, { target: 'telegram' })).json()) as { url: string };
    const token = (new URL(url).searchParams.get('startapp') ?? '').replace(/^link_/, '');
    const miniApp = new Jar();
    await miniApp.post(two, '/auth/magic-link', { email: 'tg@example.com' });
    await miniApp.openLink(two, lastLinkToken(two));
    expect(await (await miniApp.post(two, '/auth/link/confirm', { token })).json()).toMatchObject({ action: 'handed-off' });
    expect(await (await visitor.get(two, `${OPERATOR}/handoff/wait`)).json()).toEqual({ waiting: true });
    expect(visitor.cookies.has('__Host-lw_operator')).toBe(false);
    expect(await (await visitor.get(two, '/auth/handoff/wait')).json()).toMatchObject({ claimed: true });
  });

  it('leaves the handoff routes out of a mount with handoff false', async () => {
    const plain = await testApp({
      auth: { sessions: { audiences: { operator: { cookie: '__Host-lw_operator' } } } },
      mount: (app) => [authRoutes(app, { audience: 'operator', prefix: OPERATOR, handoff: false })],
    });
    const ids = authRoutes(plain.app, { audience: 'operator', prefix: OPERATOR, handoff: false }).routes.map((r) => r.id);
    expect(ids).not.toContain('handoff.claim');
    expect(ids).toContain('magic-link.request');
    expect((await new Jar().post(plain, `${OPERATOR}/handoff/claim`, { token: 'x'.repeat(32) })).status).toBe(404);
    expect((await new Jar().post(plain, '/auth/handoff/claim', { token: 'x'.repeat(32) })).status).toBe(410);
  });
});

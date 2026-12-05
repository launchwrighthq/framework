// The routes that the sign-in screens need besides the sign-in routes: the options, the CSRF value
// and the JSON answer of the magic-link confirm, revoke of the other sessions, and new recovery codes.
import { AUDIT } from '@launchwrighthq/audit';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codeAt, stepAt, TOTP } from '../../../src/index.mts';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
let clock: FakeClock;

afterEach(async () => {
  await t.close();
});

async function linkSignIn(jar: Jar, email: string): Promise<void> {
  await jar.post(t, '/auth/magic-link', { email });
  await jar.openLink(t, lastLinkToken(t));
}

describe('screen routes', () => {
  beforeEach(async () => {
    clock = fakeClock('2026-11-11T10:00:01Z');
    t = await testApp({ clock });
  });

  it('gives the methods that are on and the redirects', async () => {
    const res = await new Jar().get(t, '/auth/options');
    expect(await res.json()).toEqual({
      default: 'magic-link',
      methods: ['magic-link', 'email-otp', 'password', 'fake'],
      redirects: { afterSignIn: '/', secondFactor: '/?auth=totp' },
    });
  });

  it('confirms a magic link with JSON: the CSRF value from link-csrf, then a JSON answer with next', async () => {
    const jar = new Jar();
    await jar.post(t, '/auth/magic-link', { email: 'ada@example.com' });
    const token = lastLinkToken(t);
    const first = (await (await jar.get(t, '/auth/link-csrf')).json()) as { csrf: string };
    const again = (await (await jar.get(t, '/auth/link-csrf')).json()) as { csrf: string };
    expect(again.csrf).toBe(first.csrf);

    const bad = await jar.post(t, `/auth/magic-link/${token}`, { token, csrf: 'x'.repeat(43) });
    expect(bad.status).toBe(403);

    const res = await t.request(`/auth/magic-link/${token}`, {
      method: 'POST',
      headers: jar.headers({ 'content-type': 'application/json', accept: 'application/json' }),
      body: JSON.stringify({ token, csrf: first.csrf }),
    });
    jar.take(res);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ next: '/', created: true });
    expect((await jar.get(t, '/auth/session')).status).toBe(200);
    expect(jar.cookies.has('__Host-lw_link')).toBe(false);
  });

  it('revokes every other session of the user and keeps this one', async () => {
    const a = new Jar();
    const b = new Jar();
    const c = new Jar();
    await linkSignIn(a, 'ada@example.com');
    await linkSignIn(b, 'ada@example.com');
    await linkSignIn(c, 'bob@example.com');
    const res = await a.post(t, '/auth/sessions/revoke-others');
    expect(await res.json()).toEqual({ revoked: 1 });
    expect((await a.get(t, '/auth/session')).status).toBe(200);
    expect((await b.get(t, '/auth/session')).status).toBe(401);
    expect((await c.get(t, '/auth/session')).status).toBe(200);
    expect((await new Jar().post(t, '/auth/sessions/revoke-others')).status).toBe(401);
  });
});

describe('new recovery codes', () => {
  beforeEach(async () => {
    clock = fakeClock('2026-11-11T10:00:01Z');
    t = await testApp({ clock });
  });

  it('needs TOTP on and a good code; the old codes stop working; an audit row is written', async () => {
    const jar = new Jar();
    await linkSignIn(jar, 'ada@example.com');
    expect((await jar.post(t, '/auth/totp/recovery-codes', { code: '123456' })).status).toBe(409);

    const { secret } = (await (await jar.post(t, '/auth/totp/enroll')).json()) as { secret: string };
    const first = (await (await jar.post(t, '/auth/totp/verify', { code: codeAt(secret, stepAt(clock.now())) })).json()) as { recoveryCodes: string[] };

    clock.set('2026-11-11T10:00:31Z');
    const now = codeAt(secret, stepAt(clock.now()));
    const wrong = now === '000000' ? '111111' : '000000';
    const refused = await jar.post(t, '/auth/totp/recovery-codes', { code: wrong });
    expect(refused.status).toBe(401);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('auth.totp.invalid');

    const res = await jar.post(t, '/auth/totp/recovery-codes', { code: now });
    const { recoveryCodes } = (await res.json()) as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(10);
    expect(recoveryCodes).not.toEqual(first.recoveryCodes);

    const totp = t.app.get(TOTP);
    const user = (await (await jar.get(t, '/auth/session')).json()) as { userId: string };
    expect(await totp.useRecoveryCode(user.userId, first.recoveryCodes[0] ?? '')).toBe(false);
    expect(await totp.useRecoveryCode(user.userId, recoveryCodes[0] ?? '')).toBe(true);
    const page = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'auth.totp.recovery.regenerate', limit: 10 });
    expect(page.rows).toHaveLength(1);
  });
});

import { DB } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { SEALED_BOX } from '@launchwrighthq/secrets';
import {
  base32Decode,
  base32Encode,
  codeAt,
  matchTotp,
  newTotpSecret,
  normalRecoveryCode,
  otpauthUri,
  RECOVERY_CODE_COUNT,
  recoveryCodeHash,
  STEP_SECONDS,
  stepAt,
  TOTP_AAD_TEMPLATE,
} from '../../../src/index.mts';
import { Jar, lastLinkToken, type TestApp, testApp } from '../../support/app.mts';

describe('TOTP codes (RFC 6238)', () => {
  // RFC 6238 appendix B, SHA-1 seed "12345678901234567890": the last 6 of the 8-digit values.
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('at %i s gives %s', (seconds, code) => {
    expect(codeAt(secret, stepAt(seconds * 1000))).toBe(code);
  });

  it('takes one step of drift each way and never a used step', () => {
    const now = 1_234_567_890_000;
    const step = stepAt(now);
    expect(matchTotp(secret, codeAt(secret, step - 1), now, null)).toBe(step - 1);
    expect(matchTotp(secret, codeAt(secret, step + 1), now, null)).toBe(step + 1);
    expect(matchTotp(secret, codeAt(secret, step - 2), now, null)).toBeNull();
    expect(matchTotp(secret, codeAt(secret, step), now, step)).toBeNull();
    expect(matchTotp(secret, 'abcdef', now, null)).toBeNull();
  });

  it('reads recovery codes with look-alikes and builds the otpauth URI', () => {
    expect(normalRecoveryCode('abcde-fghjo')).toBe('ABCDEFGHJ0');
    expect(normalRecoveryCode('il0')).toBeNull();
    expect(otpauthUri('JBSWY3DP', 'Acme', 'ada@example.com')).toBe(
      'otpauth://totp/Acme%3Aada%40example.com?secret=JBSWY3DP&issuer=Acme&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('exports the secret, base32 and recovery code helpers that an app with its own store needs', () => {
    const secret = newTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(secret))).toBe(secret);
    expect(base32Decode('gezd gnbv')).toEqual(Buffer.from('12345'));
    expect(recoveryCodeHash('ABCDEFGHJ0')).toBe(createHash('sha256').update('ABCDEFGHJ0').digest('hex'));
    expect([RECOVERY_CODE_COUNT, STEP_SECONDS, TOTP_AAD_TEMPLATE]).toEqual([10, 30, 'auth_totp:{id}']);
  });
});

describe('second factor', () => {
  let t: TestApp;
  let clock: FakeClock;

  beforeEach(async () => {
    // A fixed time at the start of a 30-second step, so a step never changes during a test.
    clock = fakeClock('2026-11-11T10:00:01Z');
    t = await testApp({ clock });
  });

  afterEach(async () => {
    await t.close();
  });

  async function linkSignIn(jar: Jar, email: string): Promise<Response> {
    await jar.post(t, '/auth/magic-link', { email });
    return jar.openLink(t, lastLinkToken(t));
  }

  async function enroll(): Promise<{ jar: Jar; secret: string; recovery: string[] }> {
    const jar = new Jar();
    await linkSignIn(jar, 'ada@example.com');
    const e = (await (await jar.post(t, '/auth/totp/enroll')).json()) as { secret: string; uri: string };
    expect(e.uri).toContain('otpauth://totp/Launchwright%3Aada%40example.com');
    const wrong = await jar.post(t, '/auth/totp/verify', { code: '000000' === codeAt(e.secret, stepAt(clock.now())) ? '111111' : '000000' });
    expect(wrong.status).toBe(401);
    const ok = await jar.post(t, '/auth/totp/verify', { code: codeAt(e.secret, stepAt(clock.now())) });
    const { recoveryCodes } = (await ok.json()) as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(10);
    expect((await jar.post(t, '/auth/totp/enroll')).status).toBe(409);
    return { jar, secret: e.secret, recovery: recoveryCodes };
  }

  it('stores the secret sealed and the recovery codes hashed', async () => {
    const { secret, recovery } = await enroll();
    const dump = JSON.stringify((await t.app.get(DB).execute(sql`select * from auth_totp, auth_recovery_codes`)).rows);
    expect(dump).not.toContain(secret);
    for (const c of recovery) expect(dump).not.toContain(c.replace('-', ''));
    expect(dump).toContain('v1.');
  });

  it('seals the secret under the AAD of TOTP_AAD_TEMPLATE with the user id', async () => {
    const { secret } = await enroll();
    const [row] = (await t.app.get(DB).execute(sql`select user_id, secret from auth_totp`)).rows as Array<{ user_id: string; secret: string }>;
    expect(t.app.get(SEALED_BOX).open(row!.secret, TOTP_AAD_TEMPLATE.replace('{id}', row!.user_id))).toBe(secret);
  });

  it('asks for the code after the link, refuses a used code, and signs in with the next one', async () => {
    const { secret } = await enroll();
    const jar = new Jar();
    const res = await linkSignIn(jar, 'ada@example.com');
    expect(res.headers.get('location')).toBe('/?auth=totp');
    expect(jar.cookies.has('__Host-lw_session')).toBe(false);
    expect(jar.cookies.has('__Host-lw_2fa')).toBe(true);
    // The step of the enrollment code is used up.
    const same = await jar.post(t, '/auth/totp/verify', { code: codeAt(secret, stepAt(clock.now())) });
    expect(same.status).toBe(401);
    const next = await jar.post(t, '/auth/totp/verify', { code: codeAt(secret, stepAt(clock.now()) + 1) });
    expect(next.status).toBe(200);
    expect(jar.cookies.has('__Host-lw_session')).toBe(true);
    expect(jar.cookies.has('__Host-lw_2fa')).toBe(false);
  });

  it('takes a recovery code once', async () => {
    const { recovery } = await enroll();
    const jar = new Jar();
    await linkSignIn(jar, 'ada@example.com');
    expect((await jar.post(t, '/auth/totp/verify', { recoveryCode: recovery[0]?.toLowerCase() })).status).toBe(200);
    const again = new Jar();
    await linkSignIn(again, 'ada@example.com');
    expect((await again.post(t, '/auth/totp/verify', { recoveryCode: recovery[0] })).status).toBe(401);
  });

  it('skips the code in a trusted browser of the same user only', async () => {
    const { secret } = await enroll();
    const jar = new Jar();
    await linkSignIn(jar, 'ada@example.com');
    const res = await jar.post(t, '/auth/totp/verify', { code: codeAt(secret, stepAt(clock.now()) + 1), trust: true });
    expect(res.status).toBe(200);
    const trusted = res.headers.getSetCookie().find((c) => c.startsWith('__Host-lw_trusted='));
    expect(trusted).toMatch(/Max-Age=2592000/);
    jar.cookies.delete('__Host-lw_session');
    expect((await linkSignIn(jar, 'ada@example.com')).headers.get('location')).toBe('/');

    const forged = new Jar();
    forged.cookies.set('__Host-lw_trusted', `${jar.cookies.get('__Host-lw_trusted')?.slice(0, -2)}xx`);
    expect((await linkSignIn(forged, 'ada@example.com')).headers.get('location')).toBe('/?auth=totp');
  });

  it('refuses a changed or missing challenge', async () => {
    await enroll();
    const jar = new Jar();
    await linkSignIn(jar, 'ada@example.com');
    jar.cookies.set('__Host-lw_2fa', `${jar.cookies.get('__Host-lw_2fa')}x`);
    const res = await jar.post(t, '/auth/totp/verify', { code: '123456' });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.challenge.invalid');
    expect((await new Jar().post(t, '/auth/totp/verify', { code: '123456' })).status).toBe(401);
  });
});

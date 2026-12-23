// Sign in with Apple by a posted identity token. The claims have the types of Apple's `id_token`
// page: `email_verified` and `is_private_email` come as a boolean or as a string. Each run makes its
// own key, so no test calls Apple.
import { createHash } from 'node:crypto';
import { HttpError } from '@launchwrighthq/http';
import { afterEach, describe, expect, it } from 'vitest';
import { AppleMethod, AUTH_METHODS, USERS } from '../../../../src/index.mts';
import { testMethodContext } from '../../../../src/testing/index.mts';
import { closeApps, Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../../support/app.mts';
import { type Emulator, emulateOidc } from '../../../support/oidc-emulator.mts';

const A = { issuer: 'https://appleid.apple.com', clientId: 'com.example.app', tokenUrl: 'https://appleid.apple.com/auth/token', jwksUrl: 'https://appleid.apple.com/auth/keys' };
const SUB = '001234.0123456789abcdef0123456789abcdef.0123';
const RAW_NONCE = 'raw-nonce-of-the-app';
const NONCE = createHash('sha256').update(RAW_NONCE).digest('hex');
const DENIED = '401 auth.credentials.invalid';

async function status(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (err === undefined) return 'passed';
  if (err instanceof HttpError) return `${err.status} ${err.code}`;
  throw err;
}

async function apple(cfg: Record<string, unknown> = {}): Promise<{ emu: Emulator; method: AppleMethod }> {
  const emu = await emulateOidc(A);
  return { emu, method: new AppleMethod({ clientId: A.clientId, ...cfg }, { fetch: emu.fetch }) };
}

afterEach(closeApps);

describe('apple', () => {
  it('gives the subject, the lower-case verified email and the facts of a token', async () => {
    const { emu, method } = await apple();
    const idToken = await emu.sign({ sub: SUB, email: 'X1@PrivateRelay.AppleID.com', email_verified: 'true', is_private_email: 'true', real_user_status: 2 });
    expect(await method.verify({ idToken }, testMethodContext())).toEqual({
      provider: 'apple',
      subject: SUB,
      email: 'x1@privaterelay.appleid.com',
      emailVerified: true,
      facts: { isPrivateEmail: true, realUserStatus: 2 },
    });
  });

  it('keeps an email unverified when Apple says false as a string or as a boolean', async () => {
    const { emu, method } = await apple();
    const ctx = testMethodContext();
    for (const verified of ['false', false]) {
      const id = await method.verify({ idToken: await emu.sign({ sub: SUB, email: 'a@example.com', email_verified: verified, jti: typeof verified }) }, ctx);
      expect(id.emailVerified).toBe(false);
    }
  });

  it('refuses another issuer, another audience, an old token, a token of another key and a missing subject', async () => {
    const { emu, method } = await apple();
    const ctx = testMethodContext();
    expect(await status(method.verify({ idToken: await emu.sign({ sub: SUB }, { issuer: 'https://accounts.google.com' }) }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await emu.sign({ sub: SUB }, { audience: 'com.example.other' }) }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await emu.sign({ sub: SUB }, { iatOffsetSeconds: -3600 }) }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await (await emulateOidc(A)).sign({ sub: SUB }) }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await emu.sign({ email: 'a@example.com' }) }, ctx))).toBe(DENIED);
  });

  it('takes the token of a second audience, such as the Services ID of the web', async () => {
    const { emu, method } = await apple({ audiences: ['com.example.web'] });
    const id = await method.verify({ idToken: await emu.sign({ sub: SUB }, { audience: 'com.example.web' }) }, testMethodContext());
    expect(id.subject).toBe(SUB);
  });

  it('passes a token with a nonce only with the raw nonce whose SHA-256 it holds', async () => {
    const { emu, method } = await apple();
    const ctx = testMethodContext();
    const signed = (n: number): Promise<string> => emu.sign({ sub: SUB, nonce: NONCE, nonce_supported: true, jti: String(n) });
    expect(await status(method.verify({ idToken: await signed(1) }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await signed(2), nonce: 'another' }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await signed(3), nonce: NONCE }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await signed(4), nonce: RAW_NONCE }, ctx))).toBe('passed');
  });

  it('refuses a token that lost the nonce on a platform that supports one', async () => {
    const { emu, method } = await apple();
    const ctx = testMethodContext();
    expect(await status(method.verify({ idToken: await emu.sign({ sub: SUB, nonce_supported: true }), nonce: RAW_NONCE }, ctx))).toBe(DENIED);
    expect(await status(method.verify({ idToken: await emu.sign({ sub: SUB, nonce_supported: false }), nonce: RAW_NONCE }, ctx))).toBe('passed');
  });

  it('takes a token once and has no redirect step', async () => {
    const { emu, method } = await apple();
    const ctx = testMethodContext();
    const idToken = await emu.sign({ sub: SUB });
    expect(await status(method.verify({ idToken }, ctx))).toBe('passed');
    expect(await status(method.verify({ idToken }, ctx))).toBe(DENIED);
    expect(await status(method.start({}, ctx))).toBe('400 auth.method.unsupported');
  });

  it('refuses a key of the redirect flow in its config', () => {
    expect(() => new AppleMethod({ clientId: A.clientId, clientSecret: 's' })).toThrow(/clientSecret/);
  });
});

describe('apple routes', () => {
  async function appleApp(): Promise<{ t: TestApp; emu: Emulator }> {
    const emu = await emulateOidc(A);
    const t = await testApp({ auth: { methods: { default: 'magic-link', drivers: { 'magic-link': {}, apple: { clientId: A.clientId } } } } });
    t.app.get(AUTH_METHODS).extend('apple', (cfg) => new AppleMethod(cfg, { fetch: emu.fetch }));
    return { t, emu };
  }

  it('signs a person in by a posted token and its raw nonce, and answers the facts', async () => {
    const { t, emu } = await appleApp();
    const idToken = await emu.sign({ sub: SUB, email: 'ada@example.com', email_verified: true, is_private_email: false, nonce: NONCE, nonce_supported: true });
    const jar = new Jar();
    const res = await jar.post(t, '/auth/oidc/apple/id-token', { idToken, nonce: RAW_NONCE });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ created: true, facts: { isPrivateEmail: false } });
    expect((await jar.get(t, '/auth/session')).status).toBe(200);
  });

  it('links an Apple identity to the signed-in user', async () => {
    const { t, emu } = await appleApp();
    const jar = new Jar();
    await jar.post(t, '/auth/magic-link', { email: 'ada@example.com' });
    await jar.openLink(t, lastLinkToken(t));
    const userId = (await t.app.get(USERS).findByEmail(TENANT, 'ada@example.com'))?.id;
    const res = await jar.post(t, '/auth/link/confirm', { method: 'apple', input: { idToken: await emu.sign({ sub: SUB }) } });
    expect(await res.json()).toEqual({ action: 'linked', userId });
  });

  it('names apple as a method with no redirect in the sign-in options', async () => {
    const { t } = await appleApp();
    expect(await (await new Jar().get(t, '/auth/options')).json()).toMatchObject({ methods: ['magic-link', 'apple'], idTokenOnly: ['apple'] });
  });
});

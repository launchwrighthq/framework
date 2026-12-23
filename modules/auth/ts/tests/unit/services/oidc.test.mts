import { HttpError } from '@launchwrighthq/http';
import type { Logger } from '@launchwrighthq/kernel';
import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_METHODS, GoogleMethod, pkceChallenge, TelegramOidcMethod } from '../../../src/index.mts';
import { testMethodContext } from '../../../src/testing/index.mts';
import { closeApps, Jar, testApp } from '../../support/app.mts';
import { emulateOidc } from '../../support/oidc-emulator.mts';

interface LogLine {
  level: string;
  msg: string;
  fields?: object;
}

/** A logger that keeps each line in `sink`, for a test that asserts on a log. */
function recordingLogger(sink: LogLine[]): Logger {
  const at = (level: string) => (msg: string, fields?: object) => void sink.push({ level, msg, ...(fields !== undefined ? { fields } : {}) });
  const log: Logger = { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error'), child: () => log };
  return log;
}

const G = {
  issuer: 'https://accounts.google.com',
  clientId: 'client-1.apps.googleusercontent.com',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
};

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  if (!(e instanceof HttpError)) throw new Error(`expected HttpError, got ${String(e)}`);
  return e;
}

afterEach(closeApps);

describe('google', () => {
  it('sends PKCE S256, state and nonce, and the verifier to the token endpoint', async () => {
    const emu = await emulateOidc(G);
    const m = new GoogleMethod({ clientId: G.clientId, clientSecret: 's3' }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    const { redirect, carry } = await m.start({}, ctx);
    const url = new URL(redirect ?? '');
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(pkceChallenge(carry?.verifier ?? ''));
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('redirect_uri')).toBe(ctx.callbackUrl);
    const code = emu.authorize(redirect ?? '', { sub: 'g-1', email: 'Ada@Example.com', email_verified: 'true', name: 'Ada' });
    const id = await m.verify({ code, state: carry?.state, carry }, ctx);
    expect(id).toEqual({ provider: 'google', subject: 'g-1', email: 'ada@example.com', emailVerified: true, displayName: 'Ada' });
    expect(emu.tokenRequests[0]?.get('code_verifier')).toBe(carry?.verifier);
    expect(emu.tokenRequests[0]?.get('client_secret')).toBe('s3');
  });

  it('refuses a token whose nonce is not the one of the start', async () => {
    const emu = await emulateOidc(G);
    const m = new GoogleMethod({ clientId: G.clientId, clientSecret: 's' }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    const first = await m.start({}, ctx);
    const second = await m.start({}, ctx);
    const code = emu.authorize(first.redirect ?? '', { sub: 'g-1' });
    const carry = { ...second.carry, state: first.carry?.state ?? '', verifier: first.carry?.verifier ?? '' };
    const err = await refusal(m.verify({ code, state: carry.state, carry }, ctx));
    expect(err.status).toBe(401);
  });

  it('refuses another audience, an old token and an unverified email as verified', async () => {
    const emu = await emulateOidc(G);
    const m = new GoogleMethod({ clientId: 'another-client', clientSecret: 's' }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    expect((await refusal(m.verify({ idToken: await emu.sign({ sub: 'x' }) }, ctx))).status).toBe(401);
    const right = new GoogleMethod({ clientId: G.clientId, clientSecret: 's' }, { fetch: emu.fetch });
    expect((await refusal(right.verify({ idToken: await emu.sign({ sub: 'x' }, { iatOffsetSeconds: -3600 }) }, ctx))).status).toBe(401);
    const id = await right.verify({ idToken: await emu.sign({ sub: 'y', email: 'a@b.co', email_verified: false }) }, ctx);
    expect(id.emailVerified).toBe(false);
  });

  it('takes a posted token of each audience, and never a code flow token of a second one', async () => {
    const emu = await emulateOidc(G);
    const ios = 'client-ios.apps.googleusercontent.com';
    const cfg = { clientId: G.clientId, clientSecret: 's', audiences: [ios] };
    const m = new GoogleMethod(cfg, { fetch: emu.fetch });
    const ctx = testMethodContext();
    expect((await m.verify({ idToken: await emu.sign({ sub: 'g-1' }) }, ctx)).subject).toBe('g-1');
    expect((await m.verify({ idToken: await emu.sign({ sub: 'g-2' }, { audience: ios }) }, ctx)).subject).toBe('g-2');
    expect((await refusal(m.verify({ idToken: await emu.sign({ sub: 'g-3' }, { audience: 'stranger' }) }, ctx))).status).toBe(401);
    const second = await emulateOidc({ ...G, clientId: ios });
    const flow = new GoogleMethod(cfg, { fetch: second.fetch });
    const { redirect, carry } = await flow.start({}, ctx);
    const code = second.authorize(redirect ?? '', { sub: 'g-4' });
    expect((await refusal(flow.verify({ code, state: carry?.state, carry }, ctx))).status).toBe(401);
  });

  it('needs no client secret with redirect false, and then takes posted tokens only', async () => {
    const emu = await emulateOidc(G);
    const m = new GoogleMethod({ clientId: G.clientId, redirect: false }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    expect((await m.verify({ idToken: await emu.sign({ sub: 'g-1' }) }, ctx)).subject).toBe('g-1');
    expect(m.supports('redirect')).toBe(false);
    expect((await refusal(m.start({}, ctx))).code).toBe('auth.method.unsupported');
    expect(() => new GoogleMethod({ clientId: G.clientId })).toThrow(/clientSecret/);
  });

  it('fetches the JWKS again for an unknown key id, once per cooldown', async () => {
    const emu = await emulateOidc(G);
    const m = new GoogleMethod({ clientId: G.clientId, clientSecret: 's' }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    await m.verify({ idToken: await emu.sign({ sub: 'a' }) }, ctx);
    expect(emu.jwksFetches).toBe(1);
    await emu.rotate();
    // The cooldown (30 s) has not passed since the first fetch.
    expect((await refusal(m.verify({ idToken: await emu.sign({ sub: 'b' }) }, ctx))).status).toBe(401);
    const later = testMethodContext({ now: () => new Date(Date.now() + 31_000) });
    const id = await m.verify({ idToken: await emu.sign({ sub: 'c' }, { iatOffsetSeconds: 31 }) }, later);
    expect(id.subject).toBe('c');
    expect(emu.jwksFetches).toBe(2);
  });
});

describe('telegram-oidc', () => {
  const T = { issuer: 'https://oauth.telegram.org', clientId: '123456', tokenUrl: 'https://oauth.telegram.org/token', jwksUrl: 'https://oauth.telegram.org/.well-known/jwks.json' };

  it('accepts the id claim as a string of digits', async () => {
    const emu = await emulateOidc(T);
    const m = new TelegramOidcMethod({ clientId: T.clientId }, { fetch: emu.fetch });
    const id = await m.verify({ idToken: await emu.sign({ id: '100000001', given_name: 'Ada' }) }, testMethodContext());
    expect(id).toEqual({ provider: 'telegram', subject: '100000001', displayName: 'Ada' });
  });

  it('maps the numeric id claim, never sub, and refuses a token without id', async () => {
    const emu = await emulateOidc(T);
    const m = new TelegramOidcMethod({ clientId: T.clientId }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    const id = await m.verify({ idToken: await emu.sign({ sub: '1234567890123456789', id: 42, given_name: 'Ada', family_name: 'L' }) }, ctx);
    expect(id).toEqual({ provider: 'telegram', subject: '42', displayName: 'Ada L' });
    expect((await refusal(m.verify({ idToken: await emu.sign({ sub: '1' }) }, ctx))).status).toBe(401);
  });

  it('refuses an id claim that is not a positive integer', async () => {
    const emu = await emulateOidc(T);
    const m = new TelegramOidcMethod({ clientId: T.clientId }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    expect((await refusal(m.verify({ idToken: await emu.sign({ id: 'abc' }) }, ctx))).status).toBe(401);
    expect((await refusal(m.verify({ idToken: await emu.sign({ id: 0 }) }, ctx))).status).toBe(401);
  });

  it('starts the code flow at the default Telegram endpoints', async () => {
    const emu = await emulateOidc(T);
    const m = new TelegramOidcMethod({ clientId: T.clientId }, { fetch: emu.fetch });
    expect(m.supports('start')).toBe(true);
    const { redirect } = await m.start({}, testMethodContext());
    const url = new URL(redirect ?? '');
    expect(url.origin + url.pathname).toBe('https://oauth.telegram.org/auth');
  });

  it('sends the client secret as HTTP Basic auth to the token endpoint', async () => {
    const emu = await emulateOidc(T);
    const secret = '123456:AAE-bot-token';
    const m = new TelegramOidcMethod({ clientId: T.clientId, clientSecret: secret }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    const { redirect, carry } = await m.start({}, ctx);
    const code = emu.authorize(redirect ?? '', { id: 99 });
    const id = await m.verify({ code, state: carry?.state, carry }, ctx);
    expect(id.subject).toBe('99');
    expect(emu.tokenRequests[0]?.has('client_secret')).toBe(false);
    expect(emu.tokenAuth[0]).toBe(`Basic ${Buffer.from(`${T.clientId}:${secret}`).toString('base64')}`);
  });

  it('warns with the method name and the cause when a credential is denied', async () => {
    const emu = await emulateOidc(T);
    const sink: LogLine[] = [];
    const m = new TelegramOidcMethod({ clientId: T.clientId }, { fetch: emu.fetch, logger: recordingLogger(sink) });
    const token = await emu.sign({ sub: '1' });
    await refusal(m.verify({ idToken: token }, testMethodContext()));
    const warn = sink.find((l) => l.level === 'warn');
    expect(warn?.fields).toMatchObject({ method: 'telegram-oidc' });
    expect((warn?.fields as { reason: string }).reason).toContain('id claim');
    expect(JSON.stringify(sink)).not.toContain(token);
  });

  it('refuses a redirect of the token endpoint and sends the code to no other host', async () => {
    const emu = await emulateOidc(T);
    const trap = await redirectTrap();
    const m = new TelegramOidcMethod({ clientId: T.clientId, clientSecret: 's', tokenUrl: `${trap.origin}/token` });
    const ctx = testMethodContext();
    const { redirect, carry } = await m.start({}, ctx);
    const code = emu.authorize(redirect ?? '', { id: 99 });
    const err = await refusal(m.verify({ code, state: carry?.state, carry }, ctx));
    expect([err.status, err.code]).toEqual([502, 'auth.oidc.unreachable']);
    expect(trap.reached).toEqual([]);
  });

  it('refuses the credential when the token endpoint refuses the code', async () => {
    const emu = await emulateOidc(T);
    const m = new TelegramOidcMethod({ clientId: T.clientId }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    const { carry } = await m.start({}, ctx);
    const err = await refusal(m.verify({ code: 'unknown', state: carry?.state, carry }, ctx));
    expect([err.status, err.code]).toEqual([401, 'auth.credentials.invalid']);
  });

  it('gives 502 when the JWKS endpoint fails', async () => {
    const m = new TelegramOidcMethod({ clientId: T.clientId, jwksUrl: 'https://oauth.telegram.org/missing.json' }, { fetch: (await emulateOidc(T)).fetch });
    const err = await refusal(m.verify({ idToken: 'a.b.c' }, testMethodContext()));
    expect([err.status, err.code]).toEqual([502, 'auth.oidc.jwks']);
  });

  it('takes a popup token once', async () => {
    const emu = await emulateOidc(T);
    const m = new TelegramOidcMethod({ clientId: T.clientId }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    const token = await emu.sign({ id: 7 });
    await m.verify({ idToken: token }, ctx);
    expect((await refusal(m.verify({ idToken: token }, ctx))).status).toBe(401);
  });
});

describe('a posted ID token', () => {
  // The last character of a 256-byte signature holds 4 spare bits, so 16 texts decode to its bytes.
  function variants(jwt: string): string[] {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const at = alphabet.indexOf(jwt.at(-1) ?? '');
    const spare = Array.from({ length: 16 }, (_, i) => alphabet[(at & 0b110000) | i] as string);
    return [...spare.map((c) => `${jwt.slice(0, -1)}${c}`), `${jwt}==`, `${jwt} `].filter((t) => t !== jwt);
  }

  it('stays spent when its signature is written another way', async () => {
    const emu = await emulateOidc(G);
    const m = new GoogleMethod({ clientId: G.clientId, redirect: false }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    const token = await emu.sign({ sub: 'g-1' });
    await m.verify({ idToken: token }, ctx);
    const passed: string[] = [];
    for (const idToken of variants(token)) {
      await m.verify({ idToken }, ctx).then(
        () => passed.push(idToken.slice(-3)),
        () => undefined,
      );
    }
    expect(passed).toEqual([]);
  });

  it('passes with the nonce that the token holds, and with no other one', async () => {
    const emu = await emulateOidc(G);
    const m = new GoogleMethod({ clientId: G.clientId, redirect: false }, { fetch: emu.fetch });
    const ctx = testMethodContext();
    expect((await refusal(m.verify({ idToken: await emu.sign({ sub: 'g-1', nonce: 'n-1' }), nonce: 'n-2' }, ctx))).status).toBe(401);
    expect((await refusal(m.verify({ idToken: await emu.sign({ sub: 'g-2' }), nonce: 'n-2' }, ctx))).status).toBe(401);
    expect((await m.verify({ idToken: await emu.sign({ sub: 'g-3', nonce: 'n-3' }), nonce: 'n-3' }, ctx)).subject).toBe('g-3');
    expect((await m.verify({ idToken: await emu.sign({ sub: 'g-4', nonce: 'n-4' }) }, ctx)).subject).toBe('g-4');
  });
});

describe('oidc routes', () => {
  it('runs start and callback with the state in a signed cookie, and refuses a callback without it', async () => {
    const t = await testApp({ auth: { methods: { default: 'magic-link', drivers: { 'magic-link': {}, google: { clientId: G.clientId, clientSecret: 's' } } } } });
    const emu = await emulateOidc(G);
    t.app.get(AUTH_METHODS).extend('google', (cfg) => new GoogleMethod(cfg, { fetch: emu.fetch }));
    const jar = new Jar();
    const start = await jar.get(t, '/auth/oidc/google/start');
    expect(start.status).toBe(302);
    const location = start.headers.get('location') ?? '';
    expect(new URL(location).searchParams.get('redirect_uri')).toBe('https://app.example.com/auth/oidc/google/callback');
    expect(jar.cookies.has('__Host-lw_oidc')).toBe(true);
    const state = new URL(location).searchParams.get('state') ?? '';
    const code = emu.authorize(location, { sub: 'g-9', email: 'nine@example.com', email_verified: true });

    expect((await new Jar().get(t, `/auth/oidc/google/callback?code=${code}&state=${state}`)).status).toBe(401);

    const code2 = emu.authorize(location, { sub: 'g-9', email: 'nine@example.com', email_verified: true });
    const done = await jar.get(t, `/auth/oidc/google/callback?code=${code2}&state=${state}`);
    expect(done.status).toBe(303);
    expect(jar.cookies.has('__Host-lw_session')).toBe(true);
    expect(jar.cookies.has('__Host-lw_oidc')).toBe(false);
    expect((await jar.get(t, '/auth/session')).status).toBe(200);
    expect((await jar.get(t, '/auth/oidc/password/start')).status).toBe(404);
  });
});

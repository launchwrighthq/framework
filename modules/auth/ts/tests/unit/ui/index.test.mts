// The part of the sign-in screens without a UI library: the catalog, the client, the QR code and
// the shared logic. tests/guards/ui-sources.test.mts reads the source files of the ui entries.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';
import {
  AUTH_MESSAGES_EN,
  type AuthCatalog,
  AuthUiError,
  catalogTranslator,
  createAuthClient,
  errorText,
  otherMethods,
  placeDigits,
  qrMatrix,
  qrSvg,
  secretGroups,
  signInMode,
} from '../../../src/ui/index.mts';

const STUB = resolve(import.meta.dirname, '../../../../stubs/locales/en/auth.json');

function leaves(catalog: AuthCatalog, prefix = 'auth'): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(catalog)) {
    if (typeof v === 'string') out.set(`${prefix}.${k}`, v);
    else for (const [kk, vv] of leaves(v, `${prefix}.${k}`)) out.set(kk, vv);
  }
  return out;
}

describe('the auth catalog', () => {
  const keys = leaves(AUTH_MESSAGES_EN);

  it('is the stub catalog that a project gets on lw add auth', () => {
    expect(JSON.parse(readFileSync(STUB, 'utf8'))).toEqual(AUTH_MESSAGES_EN);
  });

  it('holds valid ICU messages in Simplified Technical English style, with no em dash', () => {
    const parses = (text: string): boolean => {
      try {
        new IntlMessageFormat(text, 'en');
        return true;
      } catch (cause) {
        if (cause instanceof Error) return false;
        throw cause;
      }
    };
    expect([...keys].filter(([, text]) => !parses(text)).map(([key]) => key)).toEqual([]);
    expect([...keys].filter(([, text]) => text.includes('\u2014')).map(([key]) => key)).toEqual([]);
  });

  it('formats plurals and gives an unknown key back', () => {
    const t = catalogTranslator();
    expect(t('auth.common.resendIn', { seconds: 1 })).toBe('Send again in 1 second');
    expect(t('auth.errors.rateLimited', { seconds: 0 })).toBe('Too many attempts. Try again later.');
    expect(t('auth.nope.key')).toBe('auth.nope.key');
    expect(t('common.title')).toBe('common.title');
  });
});

describe('the shared screen logic', () => {
  it('places typed, pasted and autofilled digits', () => {
    const empty = ['', '', '', '', '', ''];
    expect(placeDigits(empty, 2, '7')).toEqual({ digits: ['', '', '7', '', '', ''], focus: 3 });
    expect(placeDigits(empty, 3, '12-34-56')).toEqual({ digits: ['1', '2', '3', '4', '5', '6'], focus: 5 });
    expect(placeDigits(empty, 4, '98')).toEqual({ digits: ['', '', '', '', '9', '8'], focus: 5 });
    expect(placeDigits(empty, 0, 'abc')).toEqual({ digits: empty, focus: 0 });
  });

  it('picks the sign-in mode and groups the secret', () => {
    const redirects = { afterSignIn: '/', secondFactor: '/2fa' };
    expect(signInMode({ default: 'magic-link', methods: ['magic-link', 'email-otp'], redirects })).toBe('link');
    expect(signInMode({ default: 'password', methods: ['password', 'email-otp'], redirects })).toBe('code');
    expect(signInMode({ default: 'password', methods: ['password'], redirects })).toBe('none');
    expect(secretGroups('ABCDEFGHIJ')).toEqual(['ABCD', 'EFGH', 'IJ']);
  });

  it('maps every auth refusal of the routes to a catalog key', () => {
    const keys = leaves(AUTH_MESSAGES_EN);
    const codes = [
      'auth.code.locked',
      'auth.code.expired',
      'auth.link.used',
      'auth.link.expired',
      'auth.link.invalid',
      'auth.csrf.invalid',
      'auth.totp.invalid',
      'auth.challenge.invalid',
      'auth.totp.enrolled',
      'auth.totp.state',
      'auth.user.blocked',
      'auth.signup.closed',
      'auth.unauthenticated',
      'auth.method.off',
      'auth.credentials.invalid',
      'auth.input.invalid',
    ];
    expect(codes.filter((code) => !keys.has(errorText(new AuthUiError(400, code, code)).key))).toEqual([]);
    expect(errorText(new AuthUiError(429, 'auth.rate.limited', 'x', 9))).toEqual({ key: 'auth.errors.rateLimited', values: { seconds: 9 } });
    expect(errorText(new Error('bug'))).toEqual({ key: 'auth.errors.unknown' });
  });
});

describe('createAuthClient', () => {
  it('calls the routes under the prefix with JSON and reads a refusal with Retry-After', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = createAuthClient({
      baseUrl: 'https://api.example.com/',
      prefix: '/account/auth',
      fetch: async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith('/otp')) return Response.json({ error: { code: 'auth.rate.limited', message: 'slow' } }, { status: 429, headers: { 'retry-after': '12' } });
        return Response.json({ secondFactor: 'totp' });
      },
    });
    expect(await client.verifyCode('ada@example.com', '123456')).toEqual({ kind: 'second-factor' });
    expect(calls[0]?.url).toBe('https://api.example.com/account/auth/otp/verify');
    expect(calls[0]?.init).toMatchObject({ method: 'POST', body: JSON.stringify({ email: 'ada@example.com', code: '123456' }) });
    const err = await client.requestCode('ada@example.com').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthUiError);
    expect(err).toMatchObject({ status: 429, code: 'auth.rate.limited', kind: 'rate_limited', retryAfter: 12 });
    expect(client.oidcStartUrl('google')).toBe('https://api.example.com/account/auth/oidc/google/start');
  });

  it('calls the handoff wait, visitor, time zone, password, TOTP and sign-out routes', async () => {
    const calls: Array<{ method: string; path: string; body: unknown; stepUp: string | null }> = [];
    const answers: Record<string, unknown> = {
      '/auth/handoff/wait': { claimed: true, userId: 'u1' },
      '/auth/visitor': { visitorId: 'v1', attached: false },
      '/auth/visitor/claim': { claimed: true },
      '/auth/timezone': { timezone: 'Asia/Tokyo' },
      '/auth/oidc/telegram-oidc/id-token': { userId: 'u1' },
    };
    const client = createAuthClient({
      fetch: async (url, init) => {
        const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
        calls.push({ method: init.method ?? 'GET', path: url, body, stepUp: new Headers(init.headers).get('x-second-factor') });
        const answer = answers[url];
        return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer);
      },
    });
    expect(await client.waitHandoff()).toEqual({ waiting: false, userId: 'u1' });
    expect(await client.touchVisitor({ channel: 'ads' })).toEqual({ visitorId: 'v1', attached: false });
    await client.claimVisitor('claim-1');
    expect(await client.setTimezone('Asia/Tokyo')).toBe('Asia/Tokyo');
    await client.signOutAccount('u 2');
    await client.signOut();
    await client.changePassword('a long new password', '123456');
    await client.disableTotp('654321');
    expect(await client.signInWithIdToken('telegram-oidc', 'id.token')).toEqual({ kind: 'session', userId: 'u1' });
    expect(calls).toEqual([
      { method: 'GET', path: '/auth/handoff/wait', body: undefined, stepUp: null },
      { method: 'POST', path: '/auth/visitor', body: { channel: 'ads' }, stepUp: null },
      { method: 'POST', path: '/auth/visitor/claim', body: { claim: 'claim-1' }, stepUp: null },
      { method: 'POST', path: '/auth/timezone', body: { timezone: 'Asia/Tokyo' }, stepUp: null },
      { method: 'POST', path: '/auth/accounts/u%202/sign-out', body: {}, stepUp: null },
      { method: 'POST', path: '/auth/sign-out', body: {}, stepUp: null },
      { method: 'POST', path: '/auth/password/change', body: { password: 'a long new password' }, stepUp: '123456' },
      { method: 'POST', path: '/auth/totp/disable', body: {}, stepUp: '654321' },
      { method: 'POST', path: '/auth/oidc/telegram-oidc/id-token', body: { idToken: 'id.token' }, stepUp: null },
    ]);
  });

  it('gives waiting true while the handoff has no user', async () => {
    const client = createAuthClient({ fetch: async () => Response.json({ waiting: true }) });
    expect(await client.waitHandoff()).toEqual({ waiting: true });
  });

  it('gives status 0 and kind network when no response comes', async () => {
    const client = createAuthClient({
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(client.options()).rejects.toMatchObject({ status: 0, kind: 'network', code: 'client.network' });
  });

  it('sends the pinned account id of the tab in the account header of each call', async () => {
    const sent: Array<string | null> = [];
    let pinned: string | undefined = 'u2';
    const client = createAuthClient({
      account: { header: 'x-app-account', userId: () => pinned },
      fetch: async (_url, init) => {
        sent.push(new Headers(init.headers).get('x-app-account'));
        return Response.json({ sessionId: 's1', userId: 'u2', kind: 'user', banner: false, impersonatorId: null, expiresAt: '2026-12-01T00:00:00Z' });
      },
    });
    await client.currentSession();
    await client.revokeSession('s1');
    pinned = undefined;
    await client.currentSession();
    expect(sent).toEqual(['u2', 'u2', null]);
  });
});

describe('the QR code', () => {
  it('encodes an otpauth URI with finder patterns and a quiet zone', () => {
    const uri = 'otpauth://totp/Launchwright%3Aada%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Launchwright&algorithm=SHA1&digits=6&period=30';
    const m = qrMatrix(uri);
    expect((m.size - 17) % 4).toBe(0);
    for (const [r, c] of [
      [0, 0],
      [0, m.size - 1],
      [m.size - 1, 0],
    ] as const) {
      expect(m.dark(r, c)).toBe(true);
    }
    expect(m.dark(7, 7)).toBe(false);
    const svg = qrSvg(uri);
    expect(svg.viewBox).toBe(`0 0 ${m.size + 8} ${m.size + 8}`);
    expect(svg.path.startsWith('M4 4h1v1h-1z')).toBe(true);
  });
});

describe('otherMethods', () => {
  it('leaves out a method that has no redirect to start', () => {
    const options = { default: 'magic-link', methods: ['magic-link', 'google', 'telegram-oidc', 'apple'], redirects: { afterSignIn: '/', secondFactor: '/' } };
    expect(otherMethods(options)).toEqual(['google', 'telegram-oidc']);
    expect(otherMethods({ ...options, idTokenOnly: ['google', 'apple'] })).toEqual(['telegram-oidc']);
  });
});

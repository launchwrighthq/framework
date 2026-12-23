// One mail with a code and a link: the first of them that signs in ends the other.
import { DB } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSIONS, USERS } from '../../../../src/index.mts';
import { closeApps, Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../../support/app.mts';

const EMAIL = 'ada@example.com';
const PAIR = { default: 'email-otp', drivers: { 'email-otp': { link: true } } };

afterEach(closeApps);

const pairApp = (auth: Record<string, unknown> = {}): Promise<TestApp> => testApp({ auth: { baseUrl: 'https://app.example.com', methods: PAIR, ...auth } });

function lastCode(t: TestApp): string {
  const text = t.mail().last().message.text ?? '';
  const code = /\b(\d{6})\b/.exec(text)?.[1];
  if (code === undefined) throw new Error(`no code in: ${text}`);
  return code;
}

async function request(t: TestApp): Promise<{ code: string; token: string }> {
  expect((await new Jar().post(t, '/auth/otp', { email: EMAIL })).status).toBe(202);
  return { code: lastCode(t), token: lastLinkToken(t) };
}

const enter = (t: TestApp, code: string): Promise<Response> => new Jar().post(t, '/auth/otp/verify', { email: EMAIL, code });
const open = (t: TestApp, token: string): Promise<Response> => new Jar().openLink(t, token);
const other = (code: string): string => (code === '000000' ? '111111' : '000000');

async function codeOf(res: Response): Promise<string> {
  return `${res.status} ${((await res.json()) as { error?: { code?: string } }).error?.code}`;
}

describe('email-otp with link', () => {
  it('sends both in one mail, and the code ends the link', async () => {
    const t = await pairApp();
    const { code, token } = await request(t);
    expect((await enter(t, code)).status).toBe(200);
    expect(await codeOf(await open(t, token))).toBe('410 auth.link.used');
  });

  it('ends the code when the link signs in', async () => {
    const t = await pairApp();
    const { code, token } = await request(t);
    expect((await open(t, token)).status).toBe(303);
    expect(await codeOf(await enter(t, code))).toBe('401 auth.credentials.invalid');
  });

  it('ends the code also when the magic-link method is on', async () => {
    const t = await pairApp({ methods: { default: 'email-otp', drivers: { 'email-otp': { link: true }, 'magic-link': {} } } });
    const { code, token } = await request(t);
    expect((await open(t, token)).status).toBe(303);
    expect(await codeOf(await enter(t, code))).toBe('401 auth.credentials.invalid');
  });

  it('closes the code and the link of an older mail', async () => {
    const t = await pairApp();
    const old = await request(t);
    const fresh = await request(t);
    expect(await codeOf(await open(t, old.token))).toBe('410 auth.link.used');
    expect((await open(t, fresh.token)).status).toBe(303);
  });

  it('keeps the link after wrong codes closed the code', async () => {
    const t = await pairApp();
    const { code, token } = await request(t);
    for (let i = 0; i < 5; i += 1) await enter(t, other(code));
    expect(await codeOf(await enter(t, code))).toBe('401 auth.credentials.invalid');
    expect((await open(t, token)).status).toBe(303);
  });

  it('stores neither the code nor the token', async () => {
    const t = await pairApp();
    const { code, token } = await request(t);
    const db = t.app.get(DB);
    const rows = [...(await db.execute(sql`select token_hash from auth_magic_links`)).rows, ...(await db.execute(sql`select code_hash from auth_email_codes`)).rows];
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(`"${code}"`);
  });

  it('mails a code only when a signed-in user links the email', async () => {
    const t = await pairApp();
    const user = await t.app.get(USERS).create(TENANT, {});
    const jar = new Jar();
    jar.cookies.set('__Host-lw_session', (await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} })).token);
    expect((await jar.post(t, '/auth/link/email-otp/start', { email: EMAIL })).status).toBe(202);
    expect(t.mail().last().message.text).not.toContain('/auth/magic-link/');
    const linked = await jar.post(t, '/auth/link/confirm', { method: 'email-otp', input: { email: EMAIL, code: lastCode(t) } });
    expect(await linked.json()).toMatchObject({ action: 'linked', userId: user.id });
  });

  it('sends the template of the pair with the code and the link', async () => {
    const t = await pairApp({ mail: { emailCodeLinkTemplate: 'auth.email-code-link' } });
    const { code, token } = await request(t);
    const { message } = t.mail().last();
    expect(message.subject).toBe(`Your sign-in code: ${code}`);
    expect(message.html).toContain(code);
    expect(message.html).toContain(`/auth/magic-link/${token}`);
    expect(message.text).toContain('expire in 10 minutes');
  });
});

describe('email-otp without link', () => {
  it('sends no link, and a link token gets 404 while magic-link is off', async () => {
    const t = await testApp({ auth: { methods: { default: 'email-otp', drivers: { 'email-otp': {} } } } });
    await new Jar().post(t, '/auth/otp', { email: EMAIL });
    expect(t.mail().last().message.text).not.toContain('/auth/magic-link/');
    expect(await codeOf(await open(t, 'x'.repeat(43)))).toBe('404 auth.method.off');
  });
});

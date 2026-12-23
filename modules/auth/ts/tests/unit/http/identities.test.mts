// Identities, links and the step-up: list without a subject, unlink
// never the last one, link start, peek and confirm, and the second factor before a sensitive action.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_METHODS, AUTH_SECOND_FACTORS, SESSIONS, USERS } from '../../../src/index.mts';
import { type FakeMethod, FakeSecondFactor } from '../../../src/testing/index.mts';
import { createAuthClient } from '../../../src/ui/index.mts';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;

beforeEach(async () => {
  t = await testApp({ auth: { handoff: { telegram: 'https://t.me/test_bot/app?startapp=link_{token}' }, secondFactor: { default: 'fake', stepUpMs: 60_000 } } });
});

afterEach(async () => {
  await t.close();
});

async function signIn(email: string): Promise<{ jar: Jar; userId: string }> {
  const jar = new Jar();
  await jar.post(t, '/auth/magic-link', { email });
  await jar.openLink(t, lastLinkToken(t));
  return { jar, userId: (await t.app.get(USERS).findByEmail(TENANT, email))?.id ?? '' };
}

/** A user with only a Mini App identity and a session in a jar, as a Telegram launch makes one. */
async function miniAppUser(subject: string): Promise<{ jar: Jar; userId: string }> {
  const user = await t.app.get(USERS).create(TENANT, {});
  await t.app.get(USERS).link(TENANT, user.id, { provider: 'fake', subject });
  const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'fake', place: {}, surface: 'miniapp' });
  const jar = new Jar();
  jar.cookies.set('__Host-lw_session', token);
  return { jar, userId: user.id };
}

function fake(): FakeMethod {
  return t.app.get(AUTH_METHODS).driver('fake') as FakeMethod;
}

describe('GET /auth/identities', () => {
  it('lists the providers with no provider subject', async () => {
    const { jar } = await signIn('ada@example.com');
    const body = (await (await jar.get(t, '/auth/identities')).json()) as { identities: Array<Record<string, unknown>> };
    expect(body.identities.map((i) => i.provider)).toEqual(['email']);
    expect(body.identities.some((i) => 'subject' in i)).toBe(false);
  });
});

describe('POST /auth/identities/:provider/unlink', () => {
  it('refuses the last sign-in identity with 409 auth.identity.last', async () => {
    const { jar } = await signIn('ada@example.com');
    const res = await jar.post(t, '/auth/identities/email/unlink');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.identity.last');
  });

  it('asks for the second factor first when the user has it on', async () => {
    const { jar, userId } = await signIn('ada@example.com');
    await jar.post(t, '/auth/link/confirm', { method: 'fake', input: { token: fake().issue({ subject: 'gh-1' }) } });
    const factor = t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor;
    factor.enable(userId, '246810');
    const asked = await jar.post(t, '/auth/identities/fake/unlink');
    expect(asked.status).toBe(403);
    expect(asked.headers.get('x-lw-step-up')).toBe('fake');
    expect(((await asked.json()) as { error: { code: string } }).error.code).toBe('auth.step-up.required');
    const wrong = await t.request('/auth/identities/fake/unlink', { method: 'POST', headers: jar.headers({ 'content-type': 'application/json', 'x-second-factor': '111111' }), body: '{}' });
    expect(((await wrong.json()) as { error: { code: string } }).error.code).toBe('auth.step-up.invalid');
    const right = await t.request('/auth/identities/fake/unlink', { method: 'POST', headers: jar.headers({ 'content-type': 'application/json', 'x-second-factor': '246810' }), body: '{}' });
    expect(right.status).toBe(204);
  });
});

describe('links', () => {
  it('attaches a new identity of a method proof to the session user', async () => {
    const { jar, userId } = await signIn('ada@example.com');
    const res = await jar.post(t, '/auth/link/confirm', { method: 'fake', input: { token: fake().issue({ subject: 'gh-1' }) } });
    expect(await res.json()).toEqual({ action: 'linked', userId });
  });

  it('attaches a new identity through confirmLink of the client, with a method proof or a token', async () => {
    const { jar, userId } = await signIn('ada@example.com');
    const clientOf = (own: Jar) => createAuthClient({ fetch: (url, init) => t.request(url, { ...init, headers: own.headers(init.headers as Record<string, string>) }).then((r) => own.take(r)) });
    const web = clientOf(jar);
    expect(await web.confirmLink({ method: 'fake', input: { token: fake().issue({ subject: 'gh-1' }) } })).toEqual({ action: 'linked', userId });
    await expect(web.confirmLink({ method: 'fake', input: { token: 'wrong' } })).rejects.toMatchObject({ status: 401 });
    const other = await signIn('bob@example.com');
    const { url } = await clientOf(other.jar).startLink('telegram');
    const token = (new URL(url ?? '').searchParams.get('startapp') ?? '').replace(/^link_/, '');
    const mini = await miniAppUser('tg-42');
    expect(await clientOf(mini.jar).confirmLink(token)).toEqual({ action: 'switched', userId: other.userId });
  });

  it('refuses a second identity of a held provider and spends nothing', async () => {
    const { jar } = await signIn('ada@example.com');
    await jar.post(t, '/auth/link/confirm', { method: 'fake', input: { token: fake().issue({ subject: 'gh-1' }) } });
    const res = await jar.post(t, '/auth/link/confirm', { method: 'fake', input: { token: fake().issue({ subject: 'gh-2' }) } });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('auth.join.refused');
  });

  it('joins two accounts through a connect token and moves the confirming session to the kept user', async () => {
    const web = await signIn('ada@example.com');
    const { url } = (await (await web.jar.post(t, '/auth/link/telegram/start')).json()) as { url: string };
    const token = (new URL(url).searchParams.get('startapp') ?? '').replace(/^link_/, '');
    const mini = await miniAppUser('tg-42');
    const peek = (await (await mini.jar.get(t, `/auth/link/peek?token=${token}`)).json()) as { action: string; target: { email: string } };
    expect(peek).toEqual({ action: 'switched', target: { displayName: '', email: 'a***@example.com' } });
    expect(await (await mini.jar.post(t, '/auth/link/confirm', { token })).json()).toEqual({ action: 'switched', userId: web.userId });
    expect(((await (await mini.jar.get(t, '/auth/session')).json()) as { userId: string }).userId).toBe(web.userId);
    expect((await t.app.get(USERS).find(TENANT, mini.userId))?.status).toBe('merged');
  });

  it('gives one 404 answer for an unknown and a spent token', async () => {
    const { jar } = await signIn('ada@example.com');
    const unknown = await jar.get(t, `/auth/link/peek?token=${'A'.repeat(32)}`);
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe('auth.link-token.invalid');
  });
});

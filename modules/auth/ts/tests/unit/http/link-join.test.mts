// The URL of a handoff or link per request, the refusal of a held provider before the start, and the
// continuation that goes from the start of a join to its end.
import type { RequestContext } from '@launchwrighthq/http';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT_MERGER, AUTH_FOLD_HOOKS, type FoldContext, FoldHookRegistry, LINK_TOKENS, rbacFoldHook, SESSIONS, USERS, VISITORS } from '../../../src/index.mts';
import { recordingFoldHook } from '../../../src/testing/index.mts';
import { closeApps, Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

const BRAND_A = 'https://t.me/brand_a_bot/app?startapp=link_{token}';
const BRANDS: Record<string, string> = { a: BRAND_A, b: 'https://t.me/brand_b_bot/app?startapp=link_{token}' };
const ORIGIN = { page: '/series/7', source: 'banner' };

afterEach(closeApps);

async function signIn(t: TestApp, jar: Jar, email: string): Promise<string> {
  await jar.post(t, '/auth/magic-link', { email });
  await jar.openLink(t, lastLinkToken(t));
  return (await t.app.get(USERS).findByEmail(TENANT, email))?.id ?? '';
}

// A user with only a Telegram identity, and its session in a jar.
async function telegramUser(t: TestApp): Promise<{ jar: Jar; userId: string }> {
  const user = await t.app.get(USERS).create(TENANT, {});
  await t.app.get(USERS).link(TENANT, user.id, { provider: 'telegram', subject: '4242' });
  const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'telegram-initdata', place: {}, surface: 'miniapp' });
  const jar = new Jar();
  jar.cookies.set('__Host-lw_session', token);
  return { jar, userId: user.id };
}

async function urlOf(res: Response): Promise<string> {
  return ((await res.json()) as { url: string }).url;
}

async function codeOf(res: Response): Promise<string> {
  return `${res.status} ${((await res.json()) as { error?: { code?: string } }).error?.code}`;
}

const startapp = (url: string): string => (new URL(url).searchParams.get('startapp') ?? '').replace(/^link_/, '');
const telegram = (ctx: RequestContext): string | undefined => BRANDS[ctx.req.headers.get('x-brand') ?? ''];

describe('a URL function of auth.handoff', () => {
  it('gives the URL of the brand of the request to the handoff and to the link start', async () => {
    const app = async (ctx: RequestContext): Promise<string> => `brand-${ctx.req.headers.get('x-brand')}://link?token={token}`;
    const t = await testApp({ auth: { handoff: { telegram, app } } });
    const jar = new Jar({ headers: { 'x-brand': 'b' } });
    await signIn(t, jar, 'ada@example.com');
    expect(await urlOf(await jar.post(t, '/auth/handoff', { target: 'telegram' }))).toMatch(/^https:\/\/t\.me\/brand_b_bot\/app\?startapp=link_[\w-]{32}$/);
    expect(await urlOf(await jar.post(t, '/auth/link/telegram/start'))).toMatch(/^https:\/\/t\.me\/brand_b_bot\/app\?startapp=link_[\w-]{32}$/);
    expect(await urlOf(await jar.post(t, '/auth/link/app/start'))).toMatch(/^brand-b:\/\/link\?token=[\w-]{32}$/);
    const visitor = new Jar({ headers: { 'x-brand': 'a' } });
    expect(await urlOf(await visitor.post(t, '/auth/handoff', { target: 'telegram' }))).toContain('brand_a_bot');
  });

  it('answers 400 auth.handoff.target and mints no token when the function gives no URL', async () => {
    const t = await testApp({ auth: { handoff: { telegram } } });
    const jar = new Jar({ headers: { 'x-brand': 'unknown' } });
    await signIn(t, jar, 'ada@example.com');
    expect(await codeOf(await jar.post(t, '/auth/handoff', { target: 'telegram' }))).toBe('400 auth.handoff.target');
    expect(await codeOf(await jar.post(t, '/auth/link/telegram/start'))).toBe('400 auth.handoff.target');
    expect(await t.app.get(LINK_TOKENS).list(TENANT, 'connect')).toEqual([]);
  });
});

describe('POST /auth/link/:method/start of a held provider', () => {
  it('answers 409 auth.identity.provider before it sends a code or mints a token', async () => {
    const t = await testApp({ auth: { handoff: { telegram: BRAND_A } } });
    const web = new Jar();
    await signIn(t, web, 'ada@example.com');
    const last = t.mail().last();
    expect(await codeOf(await web.post(t, '/auth/link/email-otp/start', { email: 'second@example.com' }))).toBe('409 auth.identity.provider');
    expect(t.mail().last()).toBe(last);
    const mini = await telegramUser(t);
    expect(await codeOf(await mini.jar.post(t, '/auth/link/telegram/start'))).toBe('409 auth.identity.provider');
    expect(await t.app.get(LINK_TOKENS).list(TENANT, 'connect')).toEqual([]);
    expect((await mini.jar.post(t, '/auth/link/email-otp/start', { email: 'second@example.com' })).status).toBe(202);
  });

  it('starts the link when a user may hold several identities of one provider', async () => {
    const t = await testApp({ auth: { identities: { onePerProvider: false } } });
    const web = new Jar();
    await signIn(t, web, 'ada@example.com');
    expect((await web.post(t, '/auth/link/email-otp/start', { email: 'second@example.com' })).status).toBe(202);
  });
});

describe('the continuation of a join', () => {
  const handoff = { telegram: BRAND_A };

  it('answers 400 for text that the database cannot store', async () => {
    const t = await testApp({ auth: { handoff } });
    const start = async (continuation: unknown): Promise<number> => (await new Jar().post(t, '/auth/handoff', { target: 'telegram', continuation })).status;
    expect(await start({ page: 'a\u0000b' })).toBe(400);
    expect(await start({ list: [{ 'k\u0000': 1 }] })).toBe(400);
    expect(await start({ page: '\ud800' })).toBe(400);
    expect(await start({ page: 'a\\u0000b' })).toBe(200);
  });

  it('comes back at the claim of a web login', async () => {
    const t = await testApp();
    const phone = new Jar();
    await signIn(t, phone, 'ada@example.com');
    const url = await urlOf(await phone.post(t, '/auth/handoff', { target: 'web', continuation: ORIGIN }));
    expect(url).not.toContain('series');
    const claimed = await new Jar().post(t, '/auth/handoff/claim', { token: new URL(url).searchParams.get('lw_login') });
    expect(await claimed.json()).toMatchObject({ claimed: true, continuation: ORIGIN });
  });

  it('comes back at the confirm in the Mini App and once at the poll of the waiting browser', async () => {
    const t = await testApp({ auth: { handoff } });
    const visitor = new Jar();
    const token = startapp(await urlOf(await visitor.post(t, '/auth/handoff', { target: 'telegram', continuation: ORIGIN })));
    const mini = await telegramUser(t);
    expect(await (await mini.jar.post(t, '/auth/link/confirm', { token })).json()).toEqual({ action: 'handed-off', userId: mini.userId, continuation: ORIGIN });
    expect(await (await visitor.get(t, '/auth/handoff/wait')).json()).toMatchObject({ claimed: true, userId: mini.userId, continuation: ORIGIN });
    expect(await (await visitor.get(t, '/auth/handoff/wait')).json()).toEqual({ waiting: true });
    const row = await t.app.get(VISITORS).find(TENANT, visitor.cookies.get('__Host-lw_visitor') ?? '');
    expect(row).toMatchObject({ pendingUserId: null, pendingContinuation: null });
  });

  it('gives a later confirm without a continuation no data of the earlier one', async () => {
    const t = await testApp();
    const visitors = t.app.get(VISITORS);
    const v = await visitors.touch(TENANT, 'c'.repeat(43));
    const { userId } = await telegramUser(t);
    await visitors.setPending(TENANT, v.id, userId, { continuation: ORIGIN });
    await visitors.setPending(TENANT, v.id, userId);
    expect(await visitors.takeJoin(TENANT, v.id)).toEqual({ userId, continuation: null });
    expect(await visitors.takeJoin(TENANT, v.id)).toBeNull();
  });

  it('reaches the fold hooks of the merge and the confirm answer, and leaves the ledger at the end', async () => {
    const seen: unknown[] = [];
    const hook = recordingFoldHook('notes', 60, { onFold: async (ctx: FoldContext) => void seen.push(ctx.continuation) });
    const t = await testApp({ auth: { handoff }, register: (app) => app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(rbacFoldHook).register(hook)) });
    const web = new Jar();
    const userId = await signIn(t, web, 'ada@example.com');
    const token = startapp(await urlOf(await web.post(t, '/auth/link/telegram/start', { continuation: ORIGIN })));
    const mini = await telegramUser(t);
    expect(await (await mini.jar.post(t, '/auth/link/confirm', { token })).json()).toEqual({ action: 'switched', userId, continuation: ORIGIN });
    expect(seen).toEqual([ORIGIN]);
    expect((await t.app.get(ACCOUNT_MERGER).list(TENANT, {}))[0]?.plan).not.toHaveProperty('continuation');
  });

  it('keeps the continuation for the hooks of a resumed merge', async () => {
    const seen: unknown[] = [];
    let locked = true;
    const hook = recordingFoldHook('notes', 60, {
      onFold: async (ctx: FoldContext) => {
        seen.push(ctx.continuation);
        if (locked) throw new Error('notes table is locked');
      },
    });
    const t = await testApp({ register: (app) => app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(rbacFoldHook).register(hook)) });
    const into = (await t.app.get(USERS).create(TENANT, {})).id;
    const from = (await t.app.get(USERS).create(TENANT, {})).id;
    const merger = t.app.get(ACCOUNT_MERGER);
    await expect(merger.merge({ tenantId: TENANT, from, into, origin: 'link', actor: into, continuation: ORIGIN })).rejects.toMatchObject({ code: 'auth.merge.step' });
    locked = false;
    const [row] = await merger.list(TENANT, {});
    await merger.resume(TENANT, row?.id ?? '');
    expect(seen).toEqual([ORIGIN, ORIGIN]);
  });

  it('refuses a continuation that is too large, is no object, or that the target cannot carry', async () => {
    const t = await testApp({ auth: { handoff } });
    const jar = new Jar();
    await signIn(t, jar, 'ada@example.com');
    const bad = '400 auth.input.invalid';
    expect(await codeOf(await jar.post(t, '/auth/handoff', { target: 'web', continuation: { note: 'x'.repeat(1100) } }))).toBe(bad);
    expect(await codeOf(await jar.post(t, '/auth/handoff', { target: 'web', continuation: 'page' }))).toBe(bad);
    expect(await codeOf(await jar.post(t, '/auth/link/telegram/start', { continuation: ['a'] }))).toBe(bad);
    expect(await codeOf(await new Jar().post(t, '/auth/handoff', { target: 'pwa', continuation: ORIGIN }))).toBe(bad);
    const mini = await telegramUser(t);
    expect(await codeOf(await mini.jar.post(t, '/auth/link/email-otp/start', { email: 'b@example.com', continuation: ORIGIN }))).toBe(bad);
  });
});

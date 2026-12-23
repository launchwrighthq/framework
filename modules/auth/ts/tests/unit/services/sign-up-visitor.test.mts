// The visitor of a sign-up that ends in another browser than it started in: an email code, a magic
// link, and a Mini App launch from "Continue in Telegram". The user-created hooks get the visitor
// whose referral the new user keeps.
import { DB } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { type HandoffUrlResolver, USER_CREATED_HOOKS, VISITORS, visitors } from '../../../src/index.mts';
import { startParamToken } from '../../../src/services/sign-up-visitor.mts';
import { signInitData } from '../../../src/testing/index.mts';
import { closeApps, Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

const BOT_TOKEN = '700001:AAaaBBbbCCccDDddEEeeFFffGGgg';

afterEach(closeApps);

interface Probe {
  t: TestApp;
  /** The visitor that each new user got. */
  seen: Array<string | null>;
}

async function probe(telegram: string | HandoffUrlResolver = 'https://t.me/test_bot/app?startapp=link_{token}', link = false): Promise<Probe> {
  const t = await testApp({
    auth: {
      ...(link ? { baseUrl: 'https://app.example.com' } : {}),
      methods: { default: 'magic-link', drivers: { 'magic-link': {}, 'email-otp': { link }, 'telegram-initdata': { botToken: BOT_TOKEN } } },
      handoff: { telegram },
    },
  });
  const seen: Array<string | null> = [];
  t.app.get(USER_CREATED_HOOKS).register({ module: 'probe', order: 10, created: async (ctx) => void seen.push(ctx.visitorId) });
  return { t, seen };
}

/** A browser with a visitor row, and with `token`, the referral that the visitor holds. */
async function browser(t: TestApp, token?: string): Promise<{ jar: Jar; visitorId: string }> {
  const jar = new Jar();
  const { visitorId } = (await (await jar.post(t, '/auth/visitor', {})).json()) as { visitorId: string };
  if (token !== undefined) await t.app.get(DB).update(visitors).set({ referral: { token } }).where(eq(visitors.id, visitorId));
  return { jar, visitorId };
}

const mailedCode = (t: TestApp): string => /\b(\d{6})\b/.exec(t.mail().last().message.text ?? '')?.[1] ?? '';

const initData = (startParam: string, id = 5001): string =>
  signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: 'Reader' }), ...(startParam !== '' ? { start_param: startParam } : {}) }, BOT_TOKEN);

async function continueInTelegram(t: TestApp, jar: Jar): Promise<string> {
  const { url } = (await (await jar.post(t, '/auth/handoff', { target: 'telegram' })).json()) as { url: string };
  return new URL(url).searchParams.get('startapp') ?? '';
}

describe('the visitor of an email sign-up', () => {
  it('is the visitor that asked for the code when another browser enters it', async () => {
    const { t, seen } = await probe();
    const asked = await browser(t, 'r_first');
    await asked.jar.post(t, '/auth/otp', { email: 'ada@example.com' });
    const res = await new Jar().post(t, '/auth/otp/verify', { email: 'ada@example.com', code: mailedCode(t) });
    expect([res.status, seen]).toEqual([200, [asked.visitorId]]);
  });

  it('is the visitor that asked for the link when another browser opens it', async () => {
    const { t, seen } = await probe();
    const asked = await browser(t, 'r_first');
    await asked.jar.post(t, '/auth/magic-link', { email: 'ada@example.com' });
    const opened = await browser(t);
    await opened.jar.openLink(t, lastLinkToken(t));
    expect(seen).toEqual([asked.visitorId]);
  });

  it('is the visitor that asked for the code when another browser opens the link of the same mail', async () => {
    const { t, seen } = await probe(undefined, true);
    const asked = await browser(t, 'r_first');
    await asked.jar.post(t, '/auth/otp', { email: 'ada@example.com' });
    await (await browser(t)).jar.openLink(t, lastLinkToken(t));
    expect(seen).toEqual([asked.visitorId]);
  });

  it('stays the visitor of the finishing browser when that one holds a referral', async () => {
    const { t, seen } = await probe();
    const stranger = await browser(t, 'r_stranger');
    const own = await browser(t, 'r_own');
    await stranger.jar.post(t, '/auth/otp', { email: 'ada@example.com' });
    await own.jar.post(t, '/auth/otp/verify', { email: 'ada@example.com', code: mailedCode(t) });
    expect(seen).toEqual([own.visitorId]);
  });

  it('stays the visitor of the finishing browser when that one asked for a code too', async () => {
    const { t, seen } = await probe();
    const own = await browser(t);
    const stranger = await browser(t, 'r_stranger');
    await own.jar.post(t, '/auth/otp', { email: 'ada@example.com' });
    await stranger.jar.post(t, '/auth/otp', { email: 'ada@example.com' });
    await own.jar.post(t, '/auth/otp/verify', { email: 'ada@example.com', code: mailedCode(t) });
    expect(seen).toEqual([own.visitorId]);
  });

  it('is never a visitor that belongs to another user', async () => {
    const { t, seen } = await probe();
    const shared = await browser(t, 'r_shared');
    await shared.jar.post(t, '/auth/otp', { email: 'first@example.com' });
    await shared.jar.post(t, '/auth/otp/verify', { email: 'first@example.com', code: mailedCode(t) });
    await shared.jar.post(t, '/auth/otp', { email: 'second@example.com' });
    const other = await browser(t);
    await other.jar.post(t, '/auth/otp/verify', { email: 'second@example.com', code: mailedCode(t) });
    expect(seen).toEqual([shared.visitorId, other.visitorId]);
  });

  it('keeps the visitor of the asking browser free of the new user', async () => {
    const { t } = await probe();
    const asked = await browser(t, 'r_first');
    await asked.jar.post(t, '/auth/otp', { email: 'ada@example.com' });
    await new Jar().post(t, '/auth/otp/verify', { email: 'ada@example.com', code: mailedCode(t) });
    const row = await t.app.get(VISITORS).find(TENANT, asked.jar.cookies.get('__Host-lw_visitor') ?? '');
    expect(row?.userId).toBeNull();
  });
});

describe('the visitor of a Mini App sign-up', () => {
  it('is the visitor of the "Continue in Telegram" token, before the visitor of the Mini App', async () => {
    const { t, seen } = await probe();
    const web = await browser(t, 'r_web');
    const mini = await browser(t, 'r_mini');
    const start = await continueInTelegram(t, web.jar);
    const res = await mini.jar.post(t, '/auth/telegram/initdata', { initData: initData(start) });
    expect([res.status, seen]).toEqual([200, [web.visitorId]]);
  });

  it('is the visitor of the token when auth.handoff.telegram is a function of the request', async () => {
    const { t, seen } = await probe(async () => 'https://t.me/brand_bot/app?startapp=brand_{token}');
    const web = await browser(t, 'r_web');
    const start = await continueInTelegram(t, web.jar);
    await new Jar().post(t, '/auth/telegram/initdata', { initData: initData(start) });
    expect([start.startsWith('brand_'), seen]).toEqual([true, [web.visitorId]]);
  });

  it('is the visitor of the Mini App for a token that is not live', async () => {
    const { t, seen } = await probe();
    const mini = await browser(t);
    await mini.jar.post(t, '/auth/telegram/initdata', { initData: initData(`link_${'x'.repeat(32)}`) });
    expect(seen).toEqual([mini.visitorId]);
  });
});

describe('startParamToken', () => {
  it.each([
    ['the token of the template', 'https://t.me/b/app?startapp=link_{token}', 'link_abc', 'abc'],
    ['no token of another start parameter', 'https://t.me/b/app?startapp=link_{token}', 'r_abc', undefined],
    ['no token of a template without startapp', 'https://t.me/b?start=link_{token}', 'link_abc', undefined],
    ['no token without a template', undefined, 'link_abc', undefined],
  ])('reads a start parameter and gives %s', (_case, template, param, want) => {
    expect(startParamToken(template, param)).toBe(want);
  });
});

import { createHmac } from 'node:crypto';
import { HttpError } from '@launchwrighthq/http';
import { MINIAPP_BOTS } from '@launchwrighthq/telegram/miniapp';
import { afterEach, describe, expect, it } from 'vitest';
import { INIT_DATA_BOTS, TelegramInitDataMethod, verifyInitData, verifySignedInitData, VISITORS } from '../../../../src/index.mts';
import { initDataKeyPair, signInitData, signInitDataForBot } from '../../../../src/testing/index.mts';
import { closeApps, Jar, TENANT, testApp } from '../../../support/app.mts';

const BOT = '123456:AAE-test-bot-token-abcdefghij';
const cfg = { botToken: BOT, maxAgeSeconds: 86_400, futureSkewSeconds: 60 };
const NOW = 1_800_000_000;
const user = JSON.stringify({ id: 4242, first_name: 'Ada', last_name: 'L', language_code: 'pt-br' });

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return `${err.status} ${err.code}`;
    throw err;
  }
  return 'passed';
}

afterEach(closeApps);

describe('verifyInitData', () => {
  it('uses HMAC_SHA256(key "WebAppData", botToken) as the secret key', () => {
    const fields = { auth_date: String(NOW), user };
    const check = Object.entries(fields)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const key = createHmac('sha256', 'WebAppData').update(BOT).digest();
    const hash = createHmac('sha256', key).update(check).digest('hex');
    const raw = `${new URLSearchParams(fields).toString()}&hash=${hash}`;
    expect(verifyInitData(raw, cfg, NOW).user).toMatchObject({ id: 4242, firstName: 'Ada', languageCode: 'pt-br' });
  });

  it('takes auth_date up to 24 hours old and up to 60 seconds ahead', () => {
    const at = (d: number) => signInitData({ auth_date: String(d), user }, BOT);
    expect(code(() => verifyInitData(at(NOW - 86_400), cfg, NOW))).toBe('passed');
    expect(code(() => verifyInitData(at(NOW - 86_401), cfg, NOW))).toBe('401 auth.credentials.invalid');
    expect(code(() => verifyInitData(at(NOW + 60), cfg, NOW))).toBe('passed');
    expect(code(() => verifyInitData(at(NOW + 61), cfg, NOW))).toBe('401 auth.credentials.invalid');
  });

  it('refuses a changed field, a missing hash, a missing user and a bad user id', () => {
    const good = signInitData({ auth_date: String(NOW), user }, BOT);
    expect(code(() => verifyInitData(good.replace('4242', '4243'), cfg, NOW))).toBe('401 auth.credentials.invalid');
    expect(code(() => verifyInitData(`auth_date=${NOW}`, cfg, NOW))).toBe('401 auth.credentials.invalid');
    expect(code(() => verifyInitData(signInitData({ auth_date: String(NOW) }, BOT), cfg, NOW))).toBe('401 auth.credentials.invalid');
    expect(code(() => verifyInitData(signInitData({ auth_date: String(NOW), user: '{"id":-1}' }, BOT), cfg, NOW))).toBe('401 auth.credentials.invalid');
    expect(code(() => verifyInitData(signInitData({ auth_date: String(NOW), user: 'not json' }, BOT), cfg, NOW))).toBe('401 auth.credentials.invalid');
  });
});

describe('telegram-initdata bot', () => {
  it('signs in with the token of the bot of config telegram.bots that the method names', async () => {
    const t = await testApp({
      auth: { methods: { default: 'telegram-initdata', drivers: { 'telegram-initdata': { bot: 'brand' } } } },
      sections: { telegram: { bots: { brand: { token: BOT } } } },
    });
    const data = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user }, BOT);
    expect((await new Jar().post(t, '/auth/telegram/initdata', { initData: data })).status).toBe(200);
  });
});

describe('telegram.initdata route', () => {
  it('sets the session cookie for a Mini App and finds the same user again', async () => {
    const t = await testApp({ auth: { methods: { default: 'telegram-initdata', drivers: { 'telegram-initdata': { botToken: BOT } } } } });
    const data = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user }, BOT);
    const jar = new Jar();
    const first = await jar.post(t, '/auth/telegram/initdata', { initData: data });
    expect(first.status).toBe(200);
    const body = (await first.json()) as { userId: string; created: boolean };
    expect(body.created).toBe(true);
    expect(jar.cookies.has('__Host-lw_session')).toBe(true);
    const again = (await (await new Jar().post(t, '/auth/telegram/initdata', { initData: data })).json()) as { userId: string; created: boolean };
    expect(again).toMatchObject({ userId: body.userId, created: false });
    expect((await new Jar().post(t, '/auth/telegram/initdata', { initData: data.replace('Ada', 'Eve') })).status).toBe(401);
  });
});

describe('telegram-initdata start parameter', () => {
  it('stores the start parameter of a checked initData on the visitor that the sign-in attaches', async () => {
    const t = await testApp({ auth: { methods: { default: 'telegram-initdata', drivers: { 'telegram-initdata': { botToken: BOT } } } } });
    const data = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user, start_param: 'promo42' }, BOT);
    const miniApp = new Jar();
    expect((await miniApp.post(t, '/auth/visitor', { surface: 'miniapp', initData: data })).status).toBe(200);
    const { userId } = (await (await miniApp.post(t, '/auth/telegram/initdata', { initData: data })).json()) as { userId: string };
    const visitor = await t.app.get(VISITORS).find(TENANT, miniApp.cookies.get('__Host-lw_visitor') ?? '');
    expect(visitor).toMatchObject({ userId, firstTouch: { surface: 'miniapp', startParam: 'promo42' } });
  });

  it('refuses a changed initData and stores no visitor', async () => {
    const t = await testApp({ auth: { methods: { default: 'telegram-initdata', drivers: { 'telegram-initdata': { botToken: BOT } } } } });
    const data = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user, start_param: 'promo42' }, BOT);
    const miniApp = new Jar();
    expect((await miniApp.post(t, '/auth/visitor', { initData: data.replace('promo42', 'promo43') })).status).toBe(401);
    expect(miniApp.cookies.has('__Host-lw_visitor')).toBe(false);
  });

  it('gives an empty start parameter for a launch without one', () => {
    const method = new TelegramInitDataMethod({ botToken: BOT });
    const data = signInitData({ auth_date: String(NOW), user }, BOT);
    expect(method.startParamOf(data, new Date(NOW * 1000))).toBe('');
  });
});

/** The fixture key pair in the place of Telegram's, and a leased bot that the resolver allows. */
const TELEGRAM = initDataKeyPair();
const LEASED = 987654;
const signedCfg = { signatureKey: TELEGRAM.publicHex, maxAgeSeconds: 86_400, futureSkewSeconds: 60 };

describe('verifySignedInitData', () => {
  it('takes the signature of the bot id it was made for and nothing else', () => {
    const data = signInitDataForBot({ auth_date: String(NOW), user, start_param: 'ref-7' }, LEASED, TELEGRAM.privateKey);
    expect(verifySignedInitData(data, LEASED, signedCfg, NOW)).toMatchObject({ user: { id: 4242 }, startParam: 'ref-7' });
    expect(code(() => verifySignedInitData(data, LEASED + 1, signedCfg, NOW))).toBe('401 auth.credentials.invalid');
    expect(code(() => verifySignedInitData(data.replace('ref-7', 'ref-8'), LEASED, signedCfg, NOW))).toBe('401 auth.credentials.invalid');
    const forged = signInitDataForBot({ auth_date: String(NOW), user }, LEASED, initDataKeyPair().privateKey);
    expect(code(() => verifySignedInitData(forged, LEASED, signedCfg, NOW))).toBe('401 auth.credentials.invalid');
  });

  it('takes auth_date up to 24 hours old and up to 60 seconds ahead', () => {
    const at = (d: number) => signInitDataForBot({ auth_date: String(d), user }, LEASED, TELEGRAM.privateKey);
    expect(code(() => verifySignedInitData(at(NOW - 86_400), LEASED, signedCfg, NOW))).toBe('passed');
    expect(code(() => verifySignedInitData(at(NOW - 86_401), LEASED, signedCfg, NOW))).toBe('401 auth.credentials.invalid');
    expect(code(() => verifySignedInitData(at(NOW + 61), LEASED, signedCfg, NOW))).toBe('401 auth.credentials.invalid');
  });

  it('checks with the production key of Telegram by default', () => {
    expect(new TelegramInitDataMethod({ botToken: BOT }).config.signatureKey).toBe('production');
  });
});

describe('telegram.initdata route of a leased bot', () => {
  /** An app whose `telegram` binds the leased bot resolver: the bot `LEASED` serves the tenant. */
  async function leasedApp(): Promise<Awaited<ReturnType<typeof testApp>>> {
    return testApp({
      auth: { methods: { default: 'telegram-initdata', drivers: { 'telegram-initdata': { botToken: BOT, signatureKey: TELEGRAM.publicHex } } } },
      register: (app) => app.instance(MINIAPP_BOTS, { allows: async (tenantId, botId) => tenantId === TENANT && botId === LEASED }),
    });
  }
  const nowSec = (): number => Math.floor(Date.now() / 1000);

  it('signs in the brand bot and the leased bot as one Telegram user', async () => {
    const t = await leasedApp();
    const brand = await new Jar().post(t, '/auth/telegram/initdata', { initData: signInitData({ auth_date: String(nowSec()), user }, BOT), bot: '123456' });
    expect(brand.status).toBe(200);
    const { userId } = (await brand.json()) as { userId: string };
    const leased = await new Jar().post(t, '/auth/telegram/initdata', { initData: signInitDataForBot({ auth_date: String(nowSec()), user }, LEASED, TELEGRAM.privateKey), bot: String(LEASED) });
    expect(leased.status).toBe(200);
    expect(await leased.json()).toMatchObject({ userId, created: false });
    expect(t.app.get(INIT_DATA_BOTS).names()).toEqual(['telegram.managed']);
  });

  it('refuses a well signed launch of a bot that no resolver allows', async () => {
    const t = await leasedApp();
    const data = signInitDataForBot({ auth_date: String(nowSec()), user }, LEASED + 1, TELEGRAM.privateKey);
    expect((await new Jar().post(t, '/auth/telegram/initdata', { initData: data, bot: String(LEASED + 1) })).status).toBe(401);
  });

  it('refuses a leased bot launch with a bad signature or an expired auth_date', async () => {
    const t = await leasedApp();
    const post = async (initData: string) => (await new Jar().post(t, '/auth/telegram/initdata', { initData, bot: LEASED })).status;
    const good = signInitDataForBot({ auth_date: String(nowSec()), user }, LEASED, TELEGRAM.privateKey);
    expect(await post(good.replace('Ada', 'Eve'))).toBe(401);
    expect(await post(signInitDataForBot({ auth_date: String(nowSec() - 86_401), user }, LEASED, TELEGRAM.privateKey))).toBe(401);
    expect(await post(good)).toBe(200);
  });

  it('refuses a leased bot when telegram binds no resolver', async () => {
    const t = await testApp({ auth: { methods: { default: 'telegram-initdata', drivers: { 'telegram-initdata': { botToken: BOT, signatureKey: TELEGRAM.publicHex } } } } });
    const data = signInitDataForBot({ auth_date: String(nowSec()), user }, LEASED, TELEGRAM.privateKey);
    expect((await new Jar().post(t, '/auth/telegram/initdata', { initData: data, bot: String(LEASED) })).status).toBe(401);
  });

  it('stores the start parameter of a leased bot launch on the visitor', async () => {
    const t = await leasedApp();
    const data = signInitDataForBot({ auth_date: String(nowSec()), user, start_param: 'promo42' }, LEASED, TELEGRAM.privateKey);
    const miniApp = new Jar();
    expect((await miniApp.post(t, '/auth/visitor', { surface: 'miniapp', initData: data, bot: String(LEASED) })).status).toBe(200);
    const visitor = await t.app.get(VISITORS).find(TENANT, miniApp.cookies.get('__Host-lw_visitor') ?? '');
    expect(visitor).toMatchObject({ firstTouch: { surface: 'miniapp', startParam: 'promo42' } });
  });
});

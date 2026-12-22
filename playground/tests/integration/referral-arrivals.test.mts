// How a referral reaches the sign-up in the booted playground: the web client captures the link of
// its page and opens the target, and the `/start` of the brand bot opens the Mini App with the same
// payload. Every Bot API call goes to the fake Bot API.
import { randomUUID } from 'node:crypto';
import { visitors } from '@launchwrighthq/auth/schema';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { LINK_DETAILS, REFERRAL_LINKS } from '@launchwrighthq/referrals';
import { TELEGRAM, TELEGRAM_FETCH, webhookSecret } from '@launchwrighthq/telegram';
import { FakeBotApi, makeUpdate } from '@launchwrighthq/telegram/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startArrival } from '../../apps/client/src/arrival.mts';
import projectConfig from '../../launchwright.config.ts';
import { bindings, type Booted, bootPlayground, request } from '../support/playground.mts';

const { telegram } = projectConfig.modules;
const BOT_ID = Number(telegram.bots.brand.token.split(':')[0]);
/** The username that the fake Bot API gives the bot in `getMe`. */
const BOT_NAME = `bot${BOT_ID}_bot`;
const TARGET = { kind: 'podcast_episode', key: 'ep-7' };
const fake = new FakeBotApi();

let booted: Booted;
let token: string;
beforeAll(async () => {
  booted = await bootPlayground({
    extra: [
      bindings('test-arrivals', ['telegram', 'referrals', 'partners'], (app) => {
        app.instance(TELEGRAM_FETCH, fake.fetch);
        app.instance(LINK_DETAILS, { params: async () => [], target: async () => TARGET });
      }),
    ],
  });
  token = (await booted.app.get(REFERRAL_LINKS).getOrCreate(DEFAULT_TENANT_ID, randomUUID())).token;
});
afterAll(async () => {
  await booted?.app.shutdown();
});

describe('the arrival of the web client', () => {
  it('holds the referral of the page on the visitor and gives the target', async () => {
    const arrival = startArrival({
      baseUrl: 'https://playground.test',
      csrf: () => undefined,
      location: { pathname: '/en', search: `?ref=${token}&click_id=ck-1` },
      telegram: {},
      fetch: async (url, init) => request(booted.hono, new URL(url).pathname, init),
    });
    expect(await arrival.target).toEqual(TARGET);
    const rows = await booted.app.get(DB).select({ referral: visitors.referral }).from(visitors);
    expect(rows.map((r) => r.referral)).toContainEqual(expect.objectContaining({ token, clickId: 'ck-1', via: 'web' }));
  });
});

describe('the start of the brand bot', () => {
  it('answers a referral with a button that opens the Mini App with the same payload', async () => {
    const res = await request(booted.hono, `/tg/bots/${BOT_ID}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret(telegram.webhook.secret, BOT_ID) },
      body: JSON.stringify(makeUpdate.command('start', token, { updateId: 41 })),
    });
    expect(res.status).toBe(200);
    await booted.app.get(TELEGRAM).drain();
    const [sent] = fake.callsOf('sendMessage');
    expect(JSON.stringify(sent?.['reply_markup'])).toContain(`https://t.me/${BOT_NAME}?startapp=${token}`);
  });
});

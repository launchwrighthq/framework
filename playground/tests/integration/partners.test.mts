// The partners module on the booted playground: an operator creates a partner, the owner asks the
// bot for a link with /partner_login, spends it on the partner host and sees the partner console.
// A member that the owner removes loses the session at once. Bot API calls go to the fake Bot API.
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { PARTNER_ACCOUNTS } from '@launchwrighthq/partners';
import { TELEGRAM, TELEGRAM_FETCH, webhookSecret } from '@launchwrighthq/telegram';
import { FakeBotApi, makeUpdate, signInitDataForTest } from '@launchwrighthq/telegram/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { bindings, type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

const { telegram } = projectConfig.modules;
const PARTNER_HOST = (projectConfig.modules as unknown as { partners: { host: string } }).partners.host;
const BOT_TOKEN = telegram.bots.brand.token;
const BOT_ID = Number(BOT_TOKEN.split(':')[0]);
const CSRF = 'p'.repeat(32);
const TG_OWNER = 9101;

let booted: Booted;
const fake = new FakeBotApi();
beforeAll(async () => {
  booted = await bootPlayground({ extra: [bindings('test-telegram-fetch', ['telegram'], (app) => app.instance(TELEGRAM_FETCH, fake.fetch))] });
});
afterAll(async () => booted?.app.shutdown());

/** A request to the partner host with the partner cookie `cookie`, as JSON when `json` is given. */
async function partnerCall(path: string, opts: { cookie?: string; method?: string; json?: unknown } = {}): Promise<Response> {
  const headers = new Headers({ cookie: [`__Host-lw_csrf=${CSRF}`, ...(opts.cookie ? [opts.cookie] : [])].join('; '), 'x-csrf-token': CSRF });
  if (opts.json !== undefined) headers.set('content-type', 'application/json');
  const init: RequestInit = { method: opts.method ?? (opts.json !== undefined ? 'POST' : 'GET'), headers, ...(opts.json !== undefined ? { body: JSON.stringify(opts.json) } : {}) };
  return booted.hono.request(new Request(`https://${PARTNER_HOST}${path}`, init));
}

/** The token in the fragment of a sign-in link. */
function tokenOf(text: string | null | undefined): string {
  const found = new RegExp(`https://${PARTNER_HOST.replace('.', '\\.')}/enter#t=([A-Za-z0-9_-]+)`).exec(text ?? '');
  if (found?.[1] === undefined) throw new Error(`no partner sign-in link in: ${text}`);
  return found[1];
}

/** Spends `token` on the partner host and gives the partner session cookie. */
async function enter(token: string): Promise<string> {
  const res = await partnerCall('/auth/console/partner/enter', { json: { token } });
  expect(res.status, await res.clone().text()).toBe(200);
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('__Host-lw_partner='));
  if (cookie === undefined) throw new Error('the enter route set no partner cookie');
  return cookie.split(';')[0] as string;
}

/** Signs a Telegram user in to the Mini App, so the bot knows the app user behind it. */
async function telegramUser(tgId: number): Promise<string> {
  const user = JSON.stringify({ id: tgId, first_name: 'Mila', language_code: 'en' });
  const initData = signInitDataForTest({ auth_date: String(Math.floor(Date.now() / 1000)), user }, BOT_TOKEN);
  const res = await request(booted.hono, '/account/auth/telegram/initdata', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData }) });
  expect(res.status).toBe(200);
  const userId = await booted.app.get(PARTNER_ACCOUNTS).telegramUser(DEFAULT_TENANT_ID, tgId);
  if (userId === null) throw new Error(`no app user for Telegram user ${tgId}`);
  return userId;
}

/** Sends `/partner_login` from `tgId` to the bot and gives the text of the answer. */
async function partnerLogin(tgId: number): Promise<string | undefined> {
  fake.reset();
  const update = makeUpdate.command('partner_login', '', { updateId: 500, from: { id: tgId, is_bot: false, first_name: 'Mila' } });
  const res = await request(booted.hono, `/tg/bots/${BOT_ID}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret(telegram.webhook.secret, BOT_ID) },
    body: JSON.stringify(update),
  });
  expect(res.status).toBe(200);
  await booted.app.get(TELEGRAM).drain();
  return fake.callsOf('sendMessage')[0]?.['text'] as string | undefined;
}

describe('the partners module of the playground', () => {
  it('opens the partner console of a new partner through /partner_login and keeps it off the operator host', async () => {
    const ownerId = await telegramUser(TG_OWNER);
    const operator = await signedIn(booted.app, ['console.enter', 'partners.read', 'partners.write']);
    const created = await request(booted.hono, '/v1/console/partners', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${operator.cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF },
      body: JSON.stringify({ owner: ownerId, slug: 'acme', name: 'Acme Media' }),
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const cookie = await enter(tokenOf(await partnerLogin(TG_OWNER)));
    const me = await partnerCall('/v1/partner-console/me', { cookie });
    expect([me.status, ((await me.json()) as { kind: string }).kind]).toEqual([200, 'partner']);
    expect((await request(booted.hono, '/v1/partner-console/me', { headers: { cookie } })).status).toBe(404);
  });

  it('ends the session of a member that the owner removes', async () => {
    const owner = await signedIn(booted.app, []);
    const operator = await signedIn(booted.app, ['console.enter', 'partners.write']);
    const headers = { 'content-type': 'application/json', cookie: `${operator.cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF };
    const created = await request(booted.hono, '/v1/console/partners', { method: 'POST', headers, body: JSON.stringify({ owner: owner.userId, slug: 'north', name: 'North' }) });
    expect(created.status).toBe(201);
    const link = await request(booted.hono, '/v1/partners/console-link', { method: 'POST', headers: { cookie: `${owner.cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF } });
    const ownerCookie = await enter(tokenOf(((await link.json()) as { url: string }).url));
    const member = await signedIn(booted.app, []);
    const added = await partnerCall('/v1/partner-console/members', { cookie: ownerCookie, json: { account: member.userId, permissions: ['members.read'] } });
    const { row, loginUrl } = (await added.json()) as { row: { id: string }; loginUrl: string };
    const memberCookie = await enter(tokenOf(loginUrl));
    expect((await partnerCall('/v1/partner-console/members', { cookie: memberCookie })).status).toBe(200);
    expect((await partnerCall(`/v1/partner-console/members/${row.id}`, { cookie: ownerCookie, method: 'DELETE' })).status).toBe(200);
    expect((await partnerCall('/v1/partner-console/me', { cookie: memberCookie })).status).toBe(401);
  });
});

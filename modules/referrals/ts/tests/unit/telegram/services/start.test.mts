// The `/start` feature of the product's own bot, run on a recorded context against the links on
// PGlite. The router of `telegram` has its own tests; these check what the feature answers.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseStartPayload, REFERRAL_LINKS } from '../../../../src/index.mts';
import { referralStartDeps, referralStartFeature, type StartContext } from '../../../../src/telegram/index.mts';
import { TENANT, type TestApp, testApp } from '../../../support/app.mts';

let t: TestApp;
let token: string;

beforeEach(async () => {
  t = await testApp({ referrals: { share: { bot: 'podcasts_bot', app: 'listen' } } });
  token = (await t.app.get(REFERRAL_LINKS).getOrCreate(TENANT, randomUUID())).token;
});
afterEach(async () => {
  await t.close();
});

/** Sends `text` to the feature: the messages of the bot, and `passed` when the update went on. */
async function send(text: string, over: { kind?: string; chat?: string; username?: string | undefined } = {}) {
  const said: { text: string; keyboard: { text: string; url: string }[][] }[] = [];
  let passed = false;
  const ctx: StartContext = {
    kind: 'message',
    text,
    chat: { type: over.chat ?? 'private' },
    bot: { username: 'username' in over ? over.username : 'podcasts_bot', kind: over.kind ?? 'static', tenantId: TENANT },
    t: (key) => key,
    reply: async (line, extra) => void said.push({ text: line, keyboard: extra.keyboard }),
  };
  const [run] = referralStartFeature(referralStartDeps(t.app)).middlewares ?? [];
  await run?.(ctx, async () => {
    passed = true;
  });
  return { said, passed };
}

describe('referralStartFeature', () => {
  it('answers a referral start with a button that opens the Mini App of the bot', async () => {
    const { said, passed } = await send(`/start ${token}`);
    expect(said).toEqual([{ text: 'telegram.managed.welcome', keyboard: [[{ text: 'telegram.managed.open', url: `https://t.me/podcasts_bot/listen?startapp=${token}` }]] }]);
    expect(passed).toBe(false);
  });

  it('gives the button the code, the click id and the parameters of the start', async () => {
    const { said } = await send(`/start c3__${token}__p_sub1-7__c_ck-1`);
    const payload = new URL(said[0]?.keyboard[0]?.[0]?.url ?? '').searchParams.get('startapp') ?? '';
    expect(parseStartPayload(payload, 'r_')).toEqual({ token, code: 3, clickId: 'ck-1', params: { sub1: '7' } });
  });

  it.each([
    ['a start without a payload', '/start', {}],
    ['a payload that is no referral', '/start trial', {}],
    ['a token of no link', '/start r_0000000000', {}],
    ['another command', '/help', {}],
  ])('passes %s on to the product', async (_case, text, over) => {
    expect(await send(text, over)).toEqual({ said: [], passed: true });
  });

  it('opens the bot of the share config when the bot names no username', async () => {
    const { said } = await send(`/start ${token}`, { username: undefined });
    expect(said[0]?.keyboard[0]?.[0]?.url).toBe(`https://t.me/podcasts_bot/listen?startapp=${token}`);
  });

  it('leaves the start of a managed bot to the feature of its lease', async () => {
    expect(await send(`/start ${token}`, { kind: 'managed' })).toEqual({ said: [], passed: true });
  });

  it('stays silent in a group chat', async () => {
    expect(await send(`/start ${token}`, { chat: 'group' })).toEqual({ said: [], passed: true });
  });
});

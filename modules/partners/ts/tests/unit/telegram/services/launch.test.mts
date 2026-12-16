// The Mini App launch through a partner bot: Telegram's Ed25519 signature for that bot id, the start
// payload of the reader's link once, and the app user of the reader's `bot.started` fact.
import { generateKeyPairSync, sign } from 'node:crypto';
import { identities } from '@launchwrighthq/auth';
import { buildHonoApp } from '@launchwrighthq/http';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { facts, links, type PartnerRow, partnerBots } from '../../../../src/schema.mts';
import { PARTNER_BOT_LEASES, PARTNER_BOTS } from '../../../../src/services/bots-setup.mts';
import { PARTNER_REQUEST_QUEUE } from '../../../../src/services/payouts-setup.mts';
import { partnerBotLaunchRoutes } from '../../../../src/telegram/index.mts';
import { APP_HOST, type BotsApp, botsApp, face, SYSTEM, TENANT } from '../../../support/bots.mts';

const OPERATOR = { userId: 'operator-1', tenantId: TENANT, via: 'system' as const };
const OPERATOR_TG = 777001;
const BOT = { id: 444444, username: 'night_stories_bot' };
const READER = 5001;
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUBLIC_HEX = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');

let t: BotsApp;
let partner: PartnerRow;
let post: (body: unknown) => Promise<Response>;

/** `initData` as Telegram signs it for `botId` (third-party validation). */
function initData(botId: number, extra: Record<string, string> = {}): string {
  const fields: Record<string, string> = { auth_date: String(Math.floor(t.clock.now() / 1000)), user: JSON.stringify({ id: READER, first_name: 'Reader' }), ...extra };
  const check = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const signature = sign(null, Buffer.from(`${botId}:WebAppData\n${check}`), privateKey).toString('base64url');
  return new URLSearchParams({ ...fields, signature, hash: 'f'.repeat(64) }).toString();
}

/** A live bot whose reader started it without a payload: the default link of the bot applies. */
async function liveBot(): Promise<string> {
  const bot = await t.app.get(PARTNER_BOTS).request(partner, { face: face(), suggestedUsername: BOT.username }, { ...SYSTEM, userId: partner.ownerId });
  const [req] = await t.app.get(PARTNER_REQUEST_QUEUE).list(OPERATOR, { kinds: ['partners.bot'] });
  await t.app.get(PARTNER_REQUEST_QUEUE).review(req?.id as string, 'approve', OPERATOR);
  t.manager.telegramIds.set(OPERATOR.userId, OPERATOR_TG);
  await t.app.get(PARTNER_BOT_LEASES).creating(TENANT, bot.id, OPERATOR);
  await t.manager.created(OPERATOR_TG, BOT);
  await t.manager.start(BOT.id, READER, '');
  return bot.id;
}

beforeEach(async () => {
  t = await botsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  const hono = buildHonoApp(t.app, [partnerBotLaunchRoutes({ publicKey: PUBLIC_HEX })]);
  post = async (body) => hono.request(`https://${APP_HOST}/v1/partners/bot-launch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
});

afterEach(async () => {
  await t.close();
});

describe('POST /v1/partners/bot-launch', () => {
  it('gives the start payload of the default link of the bot on the first launch only', async () => {
    const id = await liveBot();
    const [link] = await t.db
      .select({ token: links.token })
      .from(links)
      .innerJoin(partnerBots, eq(partnerBots.linkId, links.id))
      .where(eq(partnerBots.id, id));
    expect(await (await post({ bot: String(BOT.id), initData: initData(BOT.id) })).json()).toEqual({ payload: link?.token });
    expect(await (await post({ bot: String(BOT.id), initData: initData(BOT.id) })).json()).toEqual({ payload: null });
  });

  it('gives the bot.started fact of the reader its app user once the reader signed in', async () => {
    await liveBot();
    const reader = (await t.signUp('reader')).userId;
    await t.db.insert(identities).values({ tenantId: TENANT, userId: reader, provider: 'telegram', subject: String(READER) });
    expect((await post({ bot: String(BOT.id), initData: initData(BOT.id) })).status).toBe(200);
    const started = await t.db.select({ userId: facts.userId }).from(facts).where(and(eq(facts.partnerId, partner.id), eq(facts.kind, 'bot.started')));
    expect(started).toEqual([{ userId: reader }]);
  });

  it('refuses initData that Telegram signed for another bot', async () => {
    await liveBot();
    const res = await post({ bot: String(BOT.id), initData: initData(BOT.id + 1) });
    expect([res.status, (await res.json()).error.code]).toEqual([401, 'partners.bot_launch.init_data']);
  });
});

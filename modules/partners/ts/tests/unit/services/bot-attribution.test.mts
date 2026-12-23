// The readers of a partner bot: the first start payload that names a bot link wins, `bot.started`
// is written once per reader, and each Mini App launch gives the link until the reader has an app user.
import { writeStartPayload } from '@launchwrighthq/referrals';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botReaders, facts, type LinkRow, type PartnerBotRow, type PartnerRow, partnerBots } from '../../../src/schema.mts';
import { PARTNER_BOT_ATTRIBUTION, PARTNER_BOT_LEASES, PARTNER_BOT_LINKS, PARTNER_BOTS } from '../../../src/services/bots-setup.mts';
import { PARTNER_REQUEST_QUEUE } from '../../../src/services/payouts-setup.mts';
import { type BotsApp, botsApp, face, SYSTEM, TENANT } from '../../support/bots.mts';

const OPERATOR = { userId: 'operator-1', tenantId: TENANT, via: 'system' as const };
const BOT = { id: 444444, username: 'night_stories_bot' };
const READER = 9001;

let t: BotsApp;
let partner: PartnerRow;
let bot: PartnerBotRow;
let extra: LinkRow;

beforeEach(async () => {
  t = await botsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  const made = await t.app.get(PARTNER_BOTS).request(partner, { face: face(), suggestedUsername: BOT.username }, { ...SYSTEM, userId: partner.ownerId });
  const [req] = await t.app.get(PARTNER_REQUEST_QUEUE).list(OPERATOR, { kinds: ['partners.bot'] });
  await t.app.get(PARTNER_REQUEST_QUEUE).review(req?.id as string, 'approve', OPERATOR);
  t.manager.telegramIds.set(OPERATOR.userId, 777001);
  await t.app.get(PARTNER_BOT_LEASES).creating(TENANT, made.id, OPERATOR);
  await t.manager.created(777001, BOT);
  bot = (await t.db.select().from(partnerBots).where(eq(partnerBots.id, made.id)))[0] as PartnerBotRow;
  extra = await t.app.get(PARTNER_BOT_LINKS).create(partner, bot, { name: 'Channel post' }, SYSTEM);
});

afterEach(async () => {
  await t.close();
});

const readerRow = async () => (await t.db.select().from(botReaders).where(and(eq(botReaders.botId, bot.id), eq(botReaders.tgUserId, String(READER)))))[0];

describe('BotAttributionService.start', () => {
  it('keeps the first bot link of a reader and writes one bot.started fact', async () => {
    const attribution = t.app.get(PARTNER_BOT_ATTRIBUTION);
    expect(await attribution.start(bot, { userId: READER, payload: `${extra.token}__c_click-1` })).toBe(true);
    const [defaultLink] = await t.app.get(PARTNER_BOT_LINKS).linksOf(bot);
    expect(await attribution.start(bot, { userId: READER, payload: defaultLink?.token as string })).toBe(false);
    expect(await readerRow()).toMatchObject({ linkId: extra.id, clickId: 'click-1' });
    const started = await t.db.select().from(facts).where(and(eq(facts.partnerId, partner.id), eq(facts.kind, 'bot.started')));
    expect(started.map((f) => [f.linkId, f.subject])).toEqual([[extra.id, `b:${bot.id}:${READER}`]]);
  });

  it('keeps the click id of the first link when a later start names another link', async () => {
    const attribution = t.app.get(PARTNER_BOT_ATTRIBUTION);
    const [defaultLink] = await t.app.get(PARTNER_BOT_LINKS).linksOf(bot);
    await attribution.start(bot, { userId: READER, payload: `${extra.token}__c_click-1` });
    await attribution.start(bot, { userId: READER, payload: `${defaultLink?.token}__c_click-2` });
    expect(await readerRow()).toMatchObject({ linkId: extra.id, clickId: 'click-1' });
    await attribution.start(bot, { userId: READER, payload: `${extra.token}__c_click-3` });
    expect(await readerRow()).toMatchObject({ linkId: extra.id, clickId: 'click-3' });
  });

  it('ignores a payload that names a link of another bot', async () => {
    const other = await t.app.get(PARTNER_BOT_LINKS).ofPayload('00000000-0000-7000-8000-000000000001', extra.token);
    expect(other).toBeNull();
  });
});

describe('BotAttributionService.launch', () => {
  /** A launch of the reader through the bot. */
  const launch = (userId: string | null, payload = '') => t.app.get(PARTNER_BOT_ATTRIBUTION).launch(TENANT, String(BOT.id), { tgUserId: READER, userId, payload });

  it('gives the link of the start row with its click id until the reader has an app user', async () => {
    await t.app.get(PARTNER_BOT_ATTRIBUTION).start(bot, { userId: READER, payload: `${extra.token}__c_a+b/c=` });
    const given = { payload: writeStartPayload({ token: extra.token, clickId: 'a+b/c=' }), linkId: extra.id, capture: true };
    expect([await launch(null), await launch(null)]).toEqual([given, given]);
    const reader = (await t.signUp('reader')).userId;
    expect([await launch(reader), await launch(reader)]).toEqual([null, null]);
  });

  it('gives the parameters of a launch that names the link of the reader', async () => {
    const payload = writeStartPayload({ token: extra.token, clickId: 'ck-1', params: { sub1: '7' } });
    expect(await launch(null, payload)).toEqual({ payload, linkId: extra.id, capture: true });
  });

  it('keeps the click id of a launch for a later launch that names no link', async () => {
    await launch(null, `${extra.token}__c_ck-1`);
    expect((await launch(null))?.payload).toBe(writeStartPayload({ token: extra.token, clickId: 'ck-1' }));
  });

  it('gives the link of a later launch of an app user with nothing to capture', async () => {
    const reader = (await t.signUp('reader')).userId;
    await launch(reader);
    expect(await launch(reader, extra.token)).toEqual({ payload: extra.token, linkId: extra.id, capture: false });
  });

  it('applies the default link to a reader who never pressed start', async () => {
    const out = await t.app.get(PARTNER_BOT_ATTRIBUTION).launch(TENANT, String(BOT.id), { tgUserId: READER, userId: null, payload: '' });
    expect(out?.linkId).toBe(bot.linkId);
    expect((await readerRow())?.firstStartedAt).toBeNull();
  });

  it('gives nothing for a bot that serves no partner', async () => {
    expect(await t.app.get(PARTNER_BOT_ATTRIBUTION).launch(TENANT, '1', { tgUserId: READER, userId: null, payload: '' })).toBeNull();
  });
});

describe('BotAttributionService.membership', () => {
  it('marks a block and clears it when the reader comes back', async () => {
    const attribution = t.app.get(PARTNER_BOT_ATTRIBUTION);
    await attribution.start(bot, { userId: READER, payload: '' });
    await attribution.membership(bot, { userId: READER, status: 'kicked' });
    expect((await readerRow())?.blockedAt).not.toBeNull();
    await attribution.membership(bot, { userId: READER, status: 'member' });
    expect((await readerRow())?.blockedAt).toBeNull();
  });
});
